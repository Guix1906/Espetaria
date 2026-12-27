-- Sanduba do Del (só schema pontox), 27/12, pedido do dono: UM toque por saída.
-- O motoboy marca os pedidos que pegou e toca em "Sair"; o primeiro fica a caminho e os outros na fila.
-- A troca é sozinha: parou perto da casa marcada e foi embora, ou a loja confirmou a entrega. "Entreguei" fica de reserva.
-- NÃO fecha venda: quem confirma a entrega continua sendo a loja.
-- As funções da 025 continuam com o mesmo nome e formato (página já aberta no celular segue funcionando).
BEGIN;

ALTER TABLE pontox.delivery_courier ADD COLUMN IF NOT EXISTS seq INT NOT NULL DEFAULT 0;
-- Desde quando está perto da casa (NULL = não está)
ALTER TABLE pontox.delivery_courier ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ;

-- Metros em linha reta; na cidade a conta plana basta
CREATE OR REPLACE FUNCTION pontox.courier_meters(a_lat DOUBLE PRECISION, a_lng DOUBLE PRECISION, b_lat DOUBLE PRECISION, b_lng DOUBLE PRECISION)
RETURNS DOUBLE PRECISION LANGUAGE sql IMMUTABLE SET search_path TO 'pontox' AS $$
    SELECT sqrt(power((a_lat - b_lat) * 110574, 2) + power((a_lng - b_lng) * 111320 * cos(radians(a_lat)), 2));
$$;

-- Próxima da fila deste celular passa a ser a entrega atual
CREATE OR REPLACE FUNCTION pontox.courier_next(p_device TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM delivery_courier WHERE device = p_device AND state = 'GOING') THEN RETURN; END IF;
    UPDATE delivery_courier SET state = 'GOING', started_at = NOW(), arrived_at = NULL, lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
     WHERE order_id = (SELECT c.order_id FROM delivery_courier c JOIN delivery_orders o ON o.id = c.order_id
                        WHERE c.device = p_device AND c.state = 'WAITING' AND o.status = 'OUT_FOR_DELIVERY' AND o.created_at > NOW() - INTERVAL '14 hours'
                        ORDER BY c.seq, o.created_at LIMIT 1);
END $$;

CREATE OR REPLACE FUNCTION pontox.driver_start_trip(p_token TEXT, p_device TEXT, p_order_ids UUID[], p_name TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE v_id UUID; v_order delivery_orders; v_other TEXT; v_seq INT; v_name TEXT := left(trim(COALESCE(p_name, '')), 40);
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    IF length(v_name) < 2 THEN RAISE EXCEPTION 'Escreva o seu nome.'; END IF;
    IF COALESCE(cardinality(p_order_ids), 0) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Marque os pedidos que você vai levar.'; END IF;
    -- Sempre na mesma ordem: dois motoboys saindo juntos não travam um ao outro
    PERFORM 1 FROM delivery_orders WHERE id = ANY (p_order_ids) ORDER BY id FOR UPDATE;
    SELECT COALESCE(MAX(seq), 0) INTO v_seq FROM delivery_courier WHERE device = p_device AND state IN ('GOING', 'WAITING');

    FOREACH v_id IN ARRAY p_order_ids LOOP
        SELECT * INTO v_order FROM delivery_orders WHERE id = v_id;
        IF NOT FOUND OR v_order.order_type <> 'DELIVERY' OR v_order.status NOT IN ('READY', 'OUT_FOR_DELIVERY') THEN
            RAISE EXCEPTION 'Um dos pedidos não está mais para entrega. Confira a lista.';
        END IF;
        SELECT c.driver_name INTO v_other FROM delivery_courier c
         WHERE c.order_id = v_id AND c.device <> p_device AND c.state IN ('GOING', 'WAITING')
           AND EXISTS (SELECT 1 FROM delivery_courier g WHERE g.device = c.device AND g.state = 'GOING' AND COALESCE(g.reported_at, g.started_at) > NOW() - INTERVAL '10 minutes');
        IF v_other IS NOT NULL THEN RAISE EXCEPTION '% já está levando o pedido %.', v_other, v_order.order_number; END IF;

        v_seq := v_seq + 1;
        INSERT INTO delivery_courier (order_id, device, driver_name, state, started_at, seq)
        VALUES (v_id, p_device, v_name, 'WAITING', NOW(), v_seq)
        ON CONFLICT (order_id) DO UPDATE SET device = p_device, driver_name = v_name, state = 'WAITING', started_at = NOW(), seq = v_seq,
            finished_at = NULL, arrived_at = NULL, lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
            WHERE NOT (delivery_courier.device IS NOT DISTINCT FROM p_device AND delivery_courier.state = 'GOING');

        -- Mesmo efeito do botão "Saiu para entrega" do painel (avisa o cliente no WhatsApp pelo gatilho de sempre)
        IF v_order.status = 'READY' THEN
            UPDATE delivery_orders SET status = 'OUT_FOR_DELIVERY', driver_name = v_name, dispatched_at = NOW(), updated_by = 'motoboy' WHERE id = v_id;
        ELSIF COALESCE(v_order.driver_name, '') = '' THEN
            UPDATE delivery_orders SET driver_name = v_name WHERE id = v_id;
        END IF;
    END LOOP;
    PERFORM courier_next(p_device);
END $$;

-- Entregas prontas ou na rua, agora com a ordem da fila e o que já foi visitado.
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
                   'state', CASE WHEN c.device = p_device OR c.state = 'DONE' THEN c.state ELSE 'NONE' END,
                   'mine', COALESCE(c.device = p_device, FALSE), 'seq', COALESCE(c.seq, 0),
                   -- Já vem marcado: pronto agora, ou mandado pela loja há pouco
                   'pick', o.status = 'READY' OR o.dispatched_at > NOW() - INTERVAL '30 minutes',
                   'other_driver', CASE WHEN c.device <> p_device AND c.state IN ('GOING', 'WAITING') THEN c.driver_name END)
               ORDER BY o.created_at)
          FROM delivery_orders o LEFT JOIN delivery_courier c ON c.order_id = o.id
         WHERE o.order_type = 'DELIVERY' AND o.status IN ('READY', 'OUT_FOR_DELIVERY') AND o.created_at > NOW() - INTERVAL '14 hours'
    ), '[]'::JSONB);
END $$;

-- Escolher outra entrega da fila (ou voltar a uma que o sistema deu como visitada). Igual à 025, só zera a chegada.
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

    UPDATE delivery_courier SET state = 'WAITING', arrived_at = NULL, lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
     WHERE device = p_device AND state = 'GOING' AND order_id <> p_order_id;
    INSERT INTO delivery_courier (order_id, device, driver_name, state, started_at)
    VALUES (p_order_id, p_device, v_name, 'GOING', NOW())
    ON CONFLICT (order_id) DO UPDATE SET device = p_device, driver_name = v_name, state = 'GOING', started_at = NOW(), finished_at = NULL,
        arrived_at = NULL, lat = NULL, lng = NULL, heading = NULL, reported_at = NULL;

    IF v_order.status = 'READY' THEN
        UPDATE delivery_orders SET status = 'OUT_FOR_DELIVERY', driver_name = v_name, dispatched_at = NOW(), updated_by = 'motoboy' WHERE id = p_order_id;
    ELSIF COALESCE(v_order.driver_name, '') = '' THEN
        UPDATE delivery_orders SET driver_name = v_name WHERE id = p_order_id;
    END IF;
END $$;

-- Posição do celular. FALSE = a entrega atual mudou (ou acabou): o celular recarrega a lista.
CREATE OR REPLACE FUNCTION pontox.driver_report(p_token TEXT, p_device TEXT, p_lat DOUBLE PRECISION, p_lng DOUBLE PRECISION, p_heading REAL DEFAULT NULL)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE v_now delivery_courier; v_status TEXT; v_away DOUBLE PRECISION; v_changed BOOLEAN := FALSE;
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Posição inválida.'; END IF;

    SELECT * INTO v_now FROM delivery_courier WHERE device = p_device AND state = 'GOING' ORDER BY started_at DESC LIMIT 1 FOR UPDATE;
    IF FOUND THEN
        SELECT status::TEXT INTO v_status FROM delivery_orders WHERE id = v_now.order_id;
        IF v_status <> 'OUT_FOR_DELIVERY' THEN
            v_changed := TRUE;  -- a loja finalizou ou cancelou
        ELSIF v_now.dest_lat IS NOT NULL THEN
            v_away := courier_meters(p_lat, p_lng, v_now.dest_lat, v_now.dest_lng);
            IF v_away <= 60 THEN
                UPDATE delivery_courier SET arrived_at = COALESCE(arrived_at, NOW()) WHERE order_id = v_now.order_id;
            ELSIF v_away > 120 AND v_now.arrived_at IS NOT NULL THEN
                -- Ficou pelo menos 40 s na porta e foi embora = entregou. Menos que isso, só passou na frente.
                IF v_now.arrived_at <= NOW() - INTERVAL '40 seconds' THEN v_changed := TRUE;
                ELSE UPDATE delivery_courier SET arrived_at = NULL WHERE order_id = v_now.order_id; END IF;
            END IF;
        END IF;
        IF v_changed THEN
            UPDATE delivery_courier SET state = 'DONE', finished_at = NOW(), arrived_at = NULL, lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
             WHERE order_id = v_now.order_id;
        END IF;
    END IF;
    PERFORM courier_next(p_device);
    UPDATE delivery_courier SET lat = p_lat, lng = p_lng, heading = p_heading, reported_at = NOW() WHERE device = p_device AND state = 'GOING';
    RETURN FOUND AND NOT v_changed;
END $$;

CREATE OR REPLACE FUNCTION pontox.driver_finish(p_token TEXT, p_device TEXT, p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    UPDATE delivery_courier SET state = 'DONE', finished_at = NOW(), arrived_at = NULL, lat = NULL, lng = NULL, heading = NULL, reported_at = NULL
     WHERE order_id = p_order_id AND device = p_device AND state IN ('GOING', 'WAITING');
    PERFORM courier_next(p_device);
END $$;

-- Cliente: igual à 025, mais quantas entregas faltam antes da dele (sem dizer de quem).
CREATE OR REPLACE FUNCTION pontox.get_courier(p_order_id UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
    SELECT jsonb_build_object(
               'dest_lat', c.dest_lat, 'dest_lng', c.dest_lng,
               'state', CASE WHEN o.status = 'OUT_FOR_DELIVERY' THEN c.state ELSE 'NONE' END,
               'driver', split_part(trim(COALESCE(c.driver_name, '')), ' ', 1),
               'before', CASE WHEN c.state = 'WAITING' THEN (
                   SELECT COUNT(*) FROM delivery_courier q JOIN delivery_orders qo ON qo.id = q.order_id
                    WHERE q.device = c.device AND q.order_id <> c.order_id AND qo.status = 'OUT_FOR_DELIVERY' AND qo.created_at > NOW() - INTERVAL '14 hours'
                      AND (q.state = 'GOING' OR (q.state = 'WAITING' AND (q.seq, qo.created_at) < (c.seq, o.created_at)))) END,
               'lat', CASE WHEN live THEN c.lat END, 'lng', CASE WHEN live THEN c.lng END,
               'heading', CASE WHEN live THEN c.heading END,
               'age', CASE WHEN live THEN EXTRACT(EPOCH FROM NOW() - c.reported_at)::INT END)
      FROM delivery_courier c JOIN delivery_orders o ON o.id = c.order_id
     CROSS JOIN LATERAL (SELECT o.status = 'OUT_FOR_DELIVERY' AND c.state = 'GOING' AND c.reported_at > NOW() - INTERVAL '30 minutes' AS live) l
     WHERE c.order_id = p_order_id;
$$;

REVOKE ALL ON FUNCTION pontox.courier_meters(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION), pontox.courier_next(TEXT),
    pontox.driver_start_trip(TEXT, TEXT, UUID[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.driver_start_trip(TEXT, TEXT, UUID[], TEXT) TO anon, authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
SELECT 'SAIDA_DO_MOTOBOY_OK' AS resultado;
