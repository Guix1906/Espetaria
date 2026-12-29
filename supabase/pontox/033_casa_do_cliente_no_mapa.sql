-- 033 (28/12, pedido do dono, SÓ no Sanduba): a casa do cliente fica guardada no WhatsApp dele.
--  * customer_places: um ponto por telefone + endereço (rua e número). Mudou de casa = outro ponto.
--  * Pedido novo (cardápio ou operador) com ponto conhecido já nasce com a casa marcada para o entregador.
--  * De onde vem o ponto: o cliente confirma no mapa ao enviar; ou, se não marcou, a parada do motoboy na porta
--    (40 s no mesmo lugar, longe da loja), guardada quando a loja confirma a entrega.
--  * Privacidade: em pedido com endereço salvo (032), feito só com o número, o ponto NÃO aparece no acompanhamento
--    (dest_hidden): só a loja e o entregador veem. Ninguém lê customer_places de fora.

CREATE TABLE IF NOT EXISTS pontox.customer_places (
    phone TEXT NOT NULL,
    place_key TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('CLIENTE', 'ENTREGA', 'ANOTA')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (phone, place_key)
);
ALTER TABLE pontox.customer_places ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pontox.customer_places FROM PUBLIC, anon, authenticated;
GRANT ALL ON pontox.customer_places TO service_role;

ALTER TABLE pontox.delivery_courier
    ADD COLUMN IF NOT EXISTS dest_hidden BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS stop_lat DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS stop_lng DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS stop_since TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS door_lat DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS door_lng DOUBLE PRECISION;

CREATE OR REPLACE FUNCTION pontox.place_phone(p_phone text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pontox', 'extensions'
AS $function$ SELECT regexp_replace(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '') $function$;

/* "Rua São José, 10" e "rua sao jose 10" são o mesmo lugar. */
CREATE OR REPLACE FUNCTION pontox.place_key(p_street text, p_number text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT regexp_replace(translate(lower(COALESCE(p_street, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^a-z0-9]', '', 'g')
        || '|' || regexp_replace(translate(lower(COALESCE(p_number, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^a-z0-9]', '', 'g');
$function$;

/* Dentro da área de entrega (a mesma conferência de set_delivery_destination). */
CREATE OR REPLACE FUNCTION pontox.in_delivery_area(p_lat double precision, p_lng double precision)
 RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO 'pontox', 'extensions'
AS $function$ SELECT COALESCE(p_lat BETWEEN -4.80 AND -4.35 AND p_lng BETWEEN -45.40 AND -44.90, false) $function$;

REVOKE ALL ON FUNCTION pontox.place_phone(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.place_key(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.in_delivery_area(double precision, double precision) FROM PUBLIC, anon, authenticated;

/* Pedido novo: já nasce com a casa marcada. Falha aqui nunca segura o pedido. */
CREATE OR REPLACE FUNCTION pontox.trg_attach_known_place()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
BEGIN
    INSERT INTO delivery_courier (order_id, dest_lat, dest_lng, dest_hidden)
    SELECT NEW.id, p.lat, p.lng, NEW.address_saved FROM customer_places p
     WHERE p.phone = place_phone(NEW.phone) AND p.place_key = place_key(NEW.address_street, NEW.address_number)
    ON CONFLICT (order_id) DO NOTHING;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'casa do pedido % não anexada: %', NEW.id, SQLERRM;
    RETURN NULL;
END $function$;
DROP TRIGGER IF EXISTS attach_known_place ON pontox.delivery_orders;
CREATE TRIGGER attach_known_place AFTER INSERT ON pontox.delivery_orders
    FOR EACH ROW WHEN (NEW.order_type = 'DELIVERY') EXECUTE FUNCTION pontox.trg_attach_known_place();

/* Entregue de verdade: guarda a casa que o cliente marcou ou, sem ela, a porta onde o motoboy parou. */
CREATE OR REPLACE FUNCTION pontox.trg_learn_place()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE v delivery_courier; v_phone TEXT := place_phone(NEW.phone);
BEGIN
    SELECT * INTO v FROM delivery_courier WHERE order_id = NEW.id;
    IF NOT FOUND OR length(v_phone) < 10 OR length(COALESCE(NEW.address_street, '')) < 3 THEN RETURN NULL; END IF;
    IF v.dest_lat IS NOT NULL THEN
        INSERT INTO customer_places (phone, place_key, lat, lng, source)
        VALUES (v_phone, place_key(NEW.address_street, NEW.address_number), v.dest_lat, v.dest_lng, 'CLIENTE')
        ON CONFLICT (phone, place_key) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, source = 'CLIENTE', updated_at = now()
            WHERE (customer_places.lat, customer_places.lng) IS DISTINCT FROM (EXCLUDED.lat, EXCLUDED.lng);
    ELSIF in_delivery_area(v.door_lat, v.door_lng) THEN
        INSERT INTO customer_places (phone, place_key, lat, lng, source)
        VALUES (v_phone, place_key(NEW.address_street, NEW.address_number), v.door_lat, v.door_lng, 'ENTREGA')
        ON CONFLICT (phone, place_key) DO NOTHING;
    END IF;
    RETURN NULL;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'casa do pedido % não guardada: %', NEW.id, SQLERRM;
    RETURN NULL;
END $function$;
DROP TRIGGER IF EXISTS learn_place ON pontox.delivery_orders;
CREATE TRIGGER learn_place AFTER UPDATE OF status ON pontox.delivery_orders
    FOR EACH ROW WHEN (NEW.status = 'DELIVERED' AND OLD.status IS DISTINCT FROM 'DELIVERED' AND NEW.order_type = 'DELIVERY')
    EXECUTE FUNCTION pontox.trg_learn_place();

REVOKE ALL ON FUNCTION pontox.trg_attach_known_place() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.trg_learn_place() FROM PUBLIC, anon, authenticated;

/* Cliente marcou a casa: vale para o pedido e, se ele digitou o endereço, já fica no número dele.
   Com endereço salvo (só o número foi digitado) espera a entrega: um estranho não troca a casa de ninguém. */
CREATE OR REPLACE FUNCTION pontox.set_delivery_destination(p_order_id uuid, p_lat double precision, p_lng double precision)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE v_order delivery_orders;
BEGIN
    IF NOT in_delivery_area(p_lat, p_lng) THEN
        RAISE EXCEPTION 'Este ponto fica fora da área de entrega.';
    END IF;
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id AND order_type = 'DELIVERY' AND status NOT IN ('DELIVERED', 'CANCELLED');
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido não encontrado ou já finalizado.';
    END IF;
    INSERT INTO delivery_courier (order_id, dest_lat, dest_lng) VALUES (p_order_id, p_lat, p_lng)
    ON CONFLICT (order_id) DO UPDATE SET dest_lat = p_lat, dest_lng = p_lng, dest_hidden = false;
    IF NOT v_order.address_saved AND length(place_phone(v_order.phone)) >= 10 THEN
        INSERT INTO customer_places (phone, place_key, lat, lng, source)
        VALUES (place_phone(v_order.phone), place_key(v_order.address_street, v_order.address_number), p_lat, p_lng, 'CLIENTE')
        ON CONFLICT (phone, place_key) DO UPDATE SET lat = EXCLUDED.lat, lng = EXCLUDED.lng, source = 'CLIENTE', updated_at = now();
    END IF;
END $function$;

/* Muda só os trechos necessários das funções que já existem; se o texto não for o esperado, para tudo. */
DO $do$
DECLARE v_def TEXT; v_new TEXT;
BEGIN
    v_def := replace(pg_get_functiondef('pontox.get_courier(uuid)'::regprocedure), E'\r', '');
    IF v_def NOT LIKE '%dest_hidden%' THEN
        v_new := replace(v_def, '''dest_lat'', c.dest_lat, ''dest_lng'', c.dest_lng,',
            '''dest_lat'', CASE WHEN NOT c.dest_hidden THEN c.dest_lat END, ''dest_lng'', CASE WHEN NOT c.dest_hidden THEN c.dest_lng END, ''marked'', c.dest_lat IS NOT NULL,');
        IF v_new = v_def THEN RAISE EXCEPTION '033: get_courier diferente do esperado'; END IF;
        EXECUTE v_new;
    END IF;

    v_def := replace(pg_get_functiondef('pontox.driver_report(text, text, double precision, double precision, real)'::regprocedure), E'\r', '');
    IF v_def NOT LIKE '%door_lat%' THEN
        v_new := replace(v_def, E'            END IF;\n        END IF;\n        IF v_changed THEN\n',
            E'            END IF;\n'
            || E'        ELSIF v_now.stop_lat IS NULL OR courier_meters(p_lat, p_lng, v_now.stop_lat, v_now.stop_lng) > 30 THEN\n'
            || E'            -- Casa não marcada (033): anota onde ele para, para aprender a porta\n'
            || E'            UPDATE delivery_courier SET stop_lat = p_lat, stop_lng = p_lng, stop_since = NOW() WHERE order_id = v_now.order_id;\n'
            || E'        ELSIF v_now.stop_since <= NOW() - INTERVAL ''40 seconds'' AND courier_meters(p_lat, p_lng, -4.5692568, -45.1307268) > 150 THEN\n'
            || E'            UPDATE delivery_courier SET door_lat = v_now.stop_lat, door_lng = v_now.stop_lng WHERE order_id = v_now.order_id;\n'
            || E'        END IF;\n        IF v_changed THEN\n');
        IF v_new = v_def THEN RAISE EXCEPTION '033: driver_report diferente do esperado'; END IF;
        EXECUTE v_new;
    END IF;
END $do$;

NOTIFY pgrst, 'reload schema';
