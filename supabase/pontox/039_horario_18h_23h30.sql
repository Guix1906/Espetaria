-- SANDUBA DO DEL (so pontox), pedido do dono em 29/12: cardapio das 18h as 23h30, folga na quinta (desfaz a 038, que valeu por minutos).
-- A Sabor da Carne segue das 18h as 23h. Mesma regra de src/lib/storeHours.ts e supabase/functions/sanduba-whatsapp/logic.ts.
BEGIN;
SET LOCAL lock_timeout = '4s';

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
    IF NOT is_staff_order() AND NOT COALESCE(delivery_hours_open(NOW()), FALSE) THEN
        RAISE EXCEPTION 'Estamos fechados no momento. Delivery das 18h às 23h30, fechado às quintas.';
    END IF;
    RETURN NEW;
END;
$$;

COMMIT;