-- ============================================================================
-- SANDUBA DO DEL (área "pontox"), pedido do dono em 23/12 (igual ao Anota AI):
--  * Delivery das 18h às 23h30, folga na QUINTA (a 009 dizia terça, até 23h).
--  * Pedido mínimo para ENTREGA (só produtos, sem a taxa) em restaurant_settings.min_delivery_order.
--  * Volta a aceitar cartão na entrega (maquininha) junto com o pagamento online.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente. Mesma regra de src/lib/storeHours.ts.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '4s';

ALTER TABLE pontox.restaurant_settings ADD COLUMN IF NOT EXISTS min_delivery_order NUMERIC(10, 2);
UPDATE pontox.restaurant_settings SET min_delivery_order = 16 WHERE min_delivery_order IS NULL;

CREATE OR REPLACE VIEW pontox.restaurant_settings_public AS
SELECT id, name, address, phone, cnpj, service_fee_percent, allow_custom_service_fee, timezone,
       pix_key, pix_key_type, pix_merchant_name, pix_merchant_city, auto_print_orders, print_paper_width,
       whatsapp_auto_enabled, whatsapp_dispatch_url, print_templates, delivery_cutoff_time, created_at, updated_at,
       delivery_eta, pickup_eta, daily_rice_flavors, daily_juice_flavors, delivery_open_override_date,
       saved_rice_flavors, pix_auto_enabled, pizza_sizes, menu_extras, min_delivery_order
  FROM pontox.restaurant_settings;

CREATE OR REPLACE FUNCTION pontox.delivery_hours_open(p_at TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
    SELECT
        COALESCE((SELECT delivery_open_override_date FROM restaurant_settings LIMIT 1) = (p_at AT TIME ZONE 'America/Sao_Paulo')::DATE, FALSE)
        OR (
            EXTRACT(DOW FROM p_at AT TIME ZONE 'America/Sao_Paulo') <> 4          -- quinta fechado
            AND (p_at AT TIME ZONE 'America/Sao_Paulo')::TIME >= TIME '18:00'
            AND (p_at AT TIME ZONE 'America/Sao_Paulo')::TIME < TIME '23:30'
        );
$$;

CREATE OR REPLACE FUNCTION pontox.enforce_delivery_hours()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    IF NOT COALESCE(delivery_hours_open(NOW()), FALSE) THEN
        RAISE EXCEPTION 'Estamos fechados no momento. Delivery das 18h às 23h30, fechado às quintas.';
    END IF;
    RETURN NEW;
END;
$$;

-- place_delivery_order: tira a recusa do cartão na entrega e confere o mínimo. Texto diferente do esperado: para tudo.
DO $do$
DECLARE
    v_def TEXT;
    v_card TEXT := $a$    IF v_payment = 'CARTAO_ENTREGA' AND COALESCE((SELECT pix_auto_enabled FROM restaurant_settings LIMIT 1), false) THEN
        RAISE EXCEPTION 'O cartão agora é pago online. Atualize a página e escolha a forma de pagamento de novo.';
    END IF;
$a$;
    v_anchor TEXT := '    UPDATE delivery_orders SET subtotal = v_subtotal, total = v_subtotal + v_fee';
    v_min TEXT := $b$    IF v_type = 'DELIVERY' AND v_subtotal < COALESCE((SELECT min_delivery_order FROM restaurant_settings LIMIT 1), 0) THEN
        RAISE EXCEPTION 'O pedido mínimo para entrega é de R$ %, sem contar a taxa.',
            replace((SELECT min_delivery_order FROM restaurant_settings LIMIT 1)::TEXT, '.', ',');
    END IF;

$b$;
BEGIN
    SELECT pg_get_functiondef('pontox.place_delivery_order(jsonb)'::regprocedure) INTO v_def;
    v_card := replace(v_card, E'\r\n', E'\n');
    v_min := replace(v_min, E'\r\n', E'\n');
    IF position('min_delivery_order' IN v_def) > 0 THEN RETURN; END IF;
    IF length(v_def) - length(replace(v_def, v_card, '')) <> length(v_card)
       OR length(v_def) - length(replace(v_def, v_anchor, '')) <> length(v_anchor) THEN
        RAISE EXCEPTION 'place_delivery_order mudou: ajuste a 012 antes de rodar.';
    END IF;
    EXECUTE replace(replace(v_def, v_card, ''), v_anchor, v_min || v_anchor);
END
$do$;

COMMIT;
