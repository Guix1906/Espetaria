-- Folga do Sanduba do Del na terça (23/12, informado pelo dono). Vinha da Sabor da Carne, que fecha na quarta.
-- Só muda o dia: horário (18h às 23h) e a exceção "abrir hoje mesmo assim" continuam iguais.

CREATE OR REPLACE FUNCTION pontox.delivery_hours_open(p_at TIMESTAMPTZ DEFAULT NOW())
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT
        COALESCE((SELECT delivery_open_override_date FROM restaurant_settings LIMIT 1) = (p_at AT TIME ZONE 'America/Sao_Paulo')::DATE, FALSE)
        OR (
            EXTRACT(DOW FROM p_at AT TIME ZONE 'America/Sao_Paulo') <> 2          -- terça fechado
            AND EXTRACT(HOUR FROM p_at AT TIME ZONE 'America/Sao_Paulo') >= 18
            AND EXTRACT(HOUR FROM p_at AT TIME ZONE 'America/Sao_Paulo') < 23
        );
$function$;

CREATE OR REPLACE FUNCTION pontox.enforce_delivery_hours()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pontox', 'extensions'
AS $function$
BEGIN
    IF NOT COALESCE(delivery_hours_open(NOW()), FALSE) THEN
        RAISE EXCEPTION 'Estamos fechados no momento. Delivery das 18h às 23h, fechado às terças.';
    END IF;
    RETURN NEW;
END;
$function$;
