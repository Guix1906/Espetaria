-- Aplicada em 30/12/2026.
-- 049 (30/12, pedido do dono, SÓ no Sanduba): um pedido = um papel, também ao cancelar entrega ou retirada.
-- Antes saía um cancelamento por setor (lanche em um papel, bebida em outro). Completa a 044. Pode rodar de novo.
DO $do$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.cancel_delivery_order(uuid, text, boolean)'::regprocedure);
BEGIN
    IF position('HAVING COUNT(*) > 0' IN v_def) > 0 THEN RETURN; END IF; -- já aplicada
    IF array_length(string_to_array(v_def, 'SELECT sector,'), 1) <> 2
       OR array_length(string_to_array(v_def, ' AND sector <> ''NONE'''), 1) <> 2
       OR array_length(string_to_array(v_def, 'GROUP BY sector'), 1) <> 2 THEN
        RAISE EXCEPTION '049: cancel_delivery_order diferente do esperado';
    END IF;
    v_def := replace(v_def, 'SELECT sector,', 'SELECT ''KITCHEN''::production_sector AS sector,');
    v_def := replace(v_def, ' AND sector <> ''NONE''', '');
    v_def := replace(v_def, 'GROUP BY sector', 'HAVING COUNT(*) > 0');
    EXECUTE v_def;
END;
$do$;
