-- Migration: 00081_dias_fechados_ano_novo.sql
-- Sabor da Carne fechada em 31/12/2026 e 01/01/2027 (pedido do dono, 28/12).
-- Só muda a trava de delivery/retirada desta loja; o Sanduba (schema pontox) não é tocado.
CREATE OR REPLACE FUNCTION public.delivery_hours_open(p_at TIMESTAMPTZ DEFAULT NOW())
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT
        COALESCE((SELECT delivery_open_override_date FROM restaurant_settings LIMIT 1) = (p_at AT TIME ZONE 'America/Sao_Paulo')::DATE, FALSE)
        OR (
            EXTRACT(DOW FROM p_at AT TIME ZONE 'America/Sao_Paulo') <> 3          -- quarta fechado
            AND (p_at AT TIME ZONE 'America/Sao_Paulo')::DATE NOT IN (DATE '2026-12-31', DATE '2027-01-01')
            AND EXTRACT(HOUR FROM p_at AT TIME ZONE 'America/Sao_Paulo') >= 18
            AND EXTRACT(HOUR FROM p_at AT TIME ZONE 'America/Sao_Paulo') < 23
        );
$$;
