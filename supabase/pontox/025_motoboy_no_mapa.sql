-- Sanduba do Del (só schema pontox), 27/12, pedido do dono: o cliente vê a moto no mapa quando o pedido sai para entrega.
-- Motoboy: abre o link da loja (#/entregador/<chave>), sem login, e toca em "Ir agora"; o celular manda a posição.
-- Cliente: só vê a posição da entrega DELE e só enquanto ela está a caminho. Ao terminar, a posição é apagada (não há histórico).
-- Tabelas novas, sem mexer em delivery_orders nem nas funções que recebem pedidos.
BEGIN;

CREATE TABLE IF NOT EXISTS pontox.driver_access (
    id    BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    token TEXT NOT NULL
);
INSERT INTO pontox.driver_access (token) VALUES (replace(gen_random_uuid()::TEXT, '-', '')) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS pontox.delivery_courier (
    order_id    UUID PRIMARY KEY REFERENCES pontox.delivery_orders(id) ON DELETE CASCADE,
    dest_lat    DOUBLE PRECISION,
    dest_lng    DOUBLE PRECISION,
    device      TEXT,
    driver_name TEXT,
    state       TEXT NOT NULL DEFAULT 'NONE' CHECK (state IN ('NONE', 'WAITING', 'GOING', 'DONE')),
    lat         DOUBLE PRECISION,
    lng         DOUBLE PRECISION,
    heading     REAL,
    reported_at TIMESTAMPTZ,
    started_at  TIMESTAMPTZ,
    finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS delivery_courier_going ON pontox.delivery_courier (device) WHERE state = 'GOING';

-- Ninguém lê nem grava direto: só pelas funções abaixo
ALTER TABLE pontox.driver_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE pontox.delivery_courier ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pontox.driver_access, pontox.delivery_courier FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pontox.check_driver_link(p_token TEXT, p_device TEXT)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    IF p_token IS NULL OR NOT EXISTS (SELECT 1 FROM driver_access WHERE token = p_token) THEN
        RAISE EXCEPTION 'Este link do motoboy não vale mais. Peça o link novo à loja.' USING ERRCODE = '42501';
    END IF;
    IF length(COALESCE(p_device, '')) NOT BETWEEN 8 AND 64 THEN RAISE EXCEPTION 'Aparelho não identificado.'; END IF;
END $$;

-- Entregas prontas ou na rua. Sem telefone nem valores: o motoboy já tem a via impressa.
CREATE OR REPLACE FUNCTION pontox.driver_deliveries(p_token TEXT, p_device TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'id', o.id, 'order_number', o.order_number, 'status', o.status,
                   'customer', split_part(trim(o.customer_name), ' ', 1),
                   'street', o.address_street, 'number', o.address_number, 'neighborhood', o.address_neighborhood,
                   'complement', o.address_complement, 'reference', o.address_reference, 'notes', o.notes,
                   'dest_lat', c.dest_lat, 'dest_lng', c.dest_lng,
                   'state', CASE WHEN c.device = p_device THEN c.state ELSE 'NONE' END,
                   'other_driver', CASE WHEN c.device <> p_device AND c.state = 'GOING' THEN c.driver_name END)
               ORDER BY o.created_at)
          FROM delivery_orders o LEFT JOIN delivery_courier c ON c.order_id = o.id
         WHERE o.order_type = 'DELIVERY' AND o.status IN ('READY', 'OUT_FOR_DELIVERY') AND o.created_at > NOW() - INTERVAL '14 hours'
    ), '[]'::JSONB);
END $$;

CREATE OR REPLACE FUNCTION pontox.driver_start(p_token TEXT, p_device TEXT, p_order_id UUID, p_name TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE v_order delivery_orders; v_other TEXT; v_name TEXT := left(trim(COALESCE(p_name, '')), 40);
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    IF length(v_name) < 2 THEN RAISE EXCEPTION 'Escreva o seu nome.'; END IF;
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND OR v_order.order_type <> 'DELIVERY' OR v_order.status NOT IN ('READY', 'OUT_FOR_DELIVERY') THEN
        RAISE EXCEPTION 'Este pedido não está mais para entrega.';
    END IF;
    SELECT driver_name INTO v_other FROM delivery_courier
     WHERE order_id = p_order_id AND state = 'GOING' AND device <> p_device AND COALESCE(reported_at, started_at) > NOW() - INTERVAL '10 minutes';
    IF v_other IS NOT NULL THEN RAISE EXCEPTION '% já está levando este pedido.', v_other; END IF;

    -- Uma entrega por vez: as outras deste motoboy ficam na fila e o cliente delas não vê a posição
    UPDATE delivery_courier SET state = 'WAITING', lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
     WHERE device = p_device AND state = 'GOING' AND order_id <> p_order_id;
    INSERT INTO delivery_courier (order_id, device, driver_name, state, started_at)
    VALUES (p_order_id, p_device, v_name, 'GOING', NOW())
    ON CONFLICT (order_id) DO UPDATE SET device = p_device, driver_name = v_name, state = 'GOING', started_at = NOW(), finished_at = NULL,
        lat = NULL, lng = NULL, heading = NULL, reported_at = NULL;

    -- Mesmo efeito do botão "Saiu para entrega" do painel (avisa o cliente no WhatsApp pelo gatilho de sempre)
    IF v_order.status = 'READY' THEN
        UPDATE delivery_orders SET status = 'OUT_FOR_DELIVERY', driver_name = v_name, dispatched_at = NOW(), updated_by = 'motoboy' WHERE id = p_order_id;
    ELSIF COALESCE(v_order.driver_name, '') = '' THEN
        UPDATE delivery_orders SET driver_name = v_name WHERE id = p_order_id;
    END IF;
END $$;

-- Posição do celular. Devolve se a entrega continua valendo (a loja pode ter finalizado ou cancelado).
CREATE OR REPLACE FUNCTION pontox.driver_report(p_token TEXT, p_device TEXT, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_heading REAL DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Posição inválida.'; END IF;
    UPDATE delivery_courier c SET state = 'DONE', finished_at = NOW(), lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
      FROM delivery_orders o WHERE o.id = c.order_id AND c.device = p_device AND c.state = 'GOING' AND o.status <> 'OUT_FOR_DELIVERY';
    UPDATE delivery_courier SET lat = p_lat, lng = p_lng, heading = p_heading, reported_at = NOW() WHERE device = p_device AND state = 'GOING';
    RETURN FOUND;
END $$;

-- "Entreguei": para de mostrar a posição. Quem confirma a entrega (e a venda) continua sendo a loja.
CREATE OR REPLACE FUNCTION pontox.driver_finish(p_token TEXT, p_device TEXT, p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    UPDATE delivery_courier SET state = 'DONE', finished_at = NOW(), lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
     WHERE order_id = p_order_id AND device = p_device AND state IN ('GOING', 'WAITING');
END $$;

-- Cliente (link do pedido): casa marcada, situação e posição. "age" vem do banco para não depender do relógio do celular.
CREATE OR REPLACE FUNCTION pontox.get_courier(p_order_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
    SELECT jsonb_build_object(
               'dest_lat', c.dest_lat, 'dest_lng', c.dest_lng,
               'state', CASE WHEN o.status = 'OUT_FOR_DELIVERY' THEN c.state ELSE 'NONE' END,
               'driver', split_part(trim(COALESCE(c.driver_name, '')), ' ', 1),
               'lat', CASE WHEN live THEN c.lat END, 'lng', CASE WHEN live THEN c.lng END,
               'heading', CASE WHEN live THEN c.heading END,
               'age', CASE WHEN live THEN EXTRACT(EPOCH FROM NOW() - c.reported_at)::INT END)
      FROM delivery_courier c JOIN delivery_orders o ON o.id = c.order_id
     CROSS JOIN LATERAL (SELECT o.status = 'OUT_FOR_DELIVERY' AND c.state = 'GOING' AND c.reported_at > NOW() - INTERVAL '30 minutes' AS live) l
     WHERE c.order_id = p_order_id;
$$;

-- Casa marcada pelo cliente no mapa (opcional). Aceita só perto da cidade.
CREATE OR REPLACE FUNCTION pontox.set_delivery_destination(p_order_id UUID, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -4.80 AND -4.35 OR p_lng NOT BETWEEN -45.40 AND -44.90 THEN
        RAISE EXCEPTION 'Este ponto fica fora da área de entrega.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM delivery_orders WHERE id = p_order_id AND order_type = 'DELIVERY' AND status NOT IN ('DELIVERED', 'CANCELLED')) THEN
        RAISE EXCEPTION 'Pedido não encontrado ou já finalizado.';
    END IF;
    INSERT INTO delivery_courier (order_id, dest_lat, dest_lng) VALUES (p_order_id, p_lat, p_lng)
    ON CONFLICT (order_id) DO UPDATE SET dest_lat = p_lat, dest_lng = p_lng;
END $$;

-- Painel: chave do link do motoboy. Trocar a chave derruba o link antigo.
CREATE OR REPLACE FUNCTION pontox.get_driver_link(p_renew BOOLEAN DEFAULT FALSE)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE v_token TEXT;
BEGIN
    PERFORM require_role(CASE WHEN p_renew THEN ARRAY['MASTER', 'GERENTE']::app_role[] ELSE ARRAY['MASTER', 'GERENTE', 'CAIXA']::app_role[] END);
    IF p_renew THEN UPDATE driver_access SET token = replace(gen_random_uuid()::TEXT, '-', ''); END IF;
    SELECT token INTO v_token FROM driver_access;
    RETURN v_token;
END $$;

REVOKE ALL ON FUNCTION pontox.check_driver_link(TEXT, TEXT), pontox.driver_deliveries(TEXT, TEXT), pontox.driver_start(TEXT, TEXT, UUID, TEXT),
    pontox.driver_report(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, REAL), pontox.driver_finish(TEXT, TEXT, UUID), pontox.get_courier(UUID),
    pontox.set_delivery_destination(UUID, DOUBLE PRECISION, DOUBLE PRECISION), pontox.get_driver_link(BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.driver_deliveries(TEXT, TEXT), pontox.driver_start(TEXT, TEXT, UUID, TEXT),
    pontox.driver_report(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, REAL), pontox.driver_finish(TEXT, TEXT, UUID), pontox.get_courier(UUID),
    pontox.set_delivery_destination(UUID, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.get_driver_link(BOOLEAN) TO authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
SELECT 'MOTOBOY_NO_MAPA_OK' AS resultado;
