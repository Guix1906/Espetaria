-- Sanduba do Del (só schema pontox), 23/12: a atendente lança no painel o pedido que chegou pelo WhatsApp.
-- place_staff_order(p_order): order_type DELIVERY, PICKUP ou LOCAL (consumo no local, vira comanda como a do cardápio).
-- Usa as mesmas funções do cardápio (preço, estoque, cupom e repetição iguais). Diferenças, só para a equipe:
--   * pode lançar fora do horário do delivery (o turno precisa estar aberto) e sem o limite de 3 pedidos por telefone;
--   * "PIX já recebido" (pix_received) entra pago e vai direto para a produção; sem isso o PIX espera o pagamento pelo link.
-- A marca 'pontox.staff_order' só existe dentro da transação desta função: pelo site ninguém consegue ligá-la.
BEGIN;
CREATE OR REPLACE FUNCTION pontox.is_staff_order() RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path TO 'pontox', 'extensions'
AS $$ SELECT COALESCE(current_setting('pontox.staff_order', true), '') = '1' $$;

DO $mig$
DECLARE v_def TEXT; r RECORD;
BEGIN
    v_def := pg_get_functiondef('pontox.place_delivery_order(jsonb)'::regprocedure);
    IF v_def NOT LIKE '%is_staff_order()%' THEN
        FOR r IN SELECT * FROM (VALUES
            ('    IF (SELECT COUNT(*) FROM delivery_orders WHERE phone = v_phone', '    IF NOT is_staff_order() AND (SELECT COUNT(*) FROM delivery_orders WHERE phone = v_phone'),
            ('    v_awaiting := v_payment IN (''PIX'', ''CARTAO_ONLINE'')', '    v_awaiting := NOT (is_staff_order() AND v_payment = ''PIX'' AND COALESCE((p_order->>''pix_received'')::BOOLEAN, false)) AND v_payment IN (''PIX'', ''CARTAO_ONLINE'')'),
            ('status, notes, confirmed_at, idempotency_key)', 'status, notes, confirmed_at, paid_at, paid_by, idempotency_key)'),
            ('CASE WHEN v_awaiting THEN NULL ELSE NOW() END, v_idem)', 'CASE WHEN v_awaiting THEN NULL ELSE NOW() END,' || chr(10) ||
             '            CASE WHEN is_staff_order() AND v_payment = ''PIX'' AND COALESCE((p_order->>''pix_received'')::BOOLEAN, false) THEN NOW() END,' || chr(10) ||
             '            CASE WHEN is_staff_order() AND v_payment = ''PIX'' AND COALESCE((p_order->>''pix_received'')::BOOLEAN, false) THEN auth.uid() END, v_idem)')
        ) v(de, para) LOOP
            IF (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de) <> 1 THEN RAISE EXCEPTION 'place_delivery_order mudou: %', left(r.de, 50); END IF;
            v_def := replace(v_def, r.de, r.para);
        END LOOP;
        EXECUTE v_def;
    END IF;

    v_def := pg_get_functiondef('pontox.enforce_delivery_hours()'::regprocedure);
    IF v_def NOT LIKE '%is_staff_order()%' THEN
        IF v_def NOT LIKE '%IF NOT COALESCE(delivery_hours_open(NOW()), FALSE) THEN%' THEN RAISE EXCEPTION 'enforce_delivery_hours mudou'; END IF;
        EXECUTE replace(v_def, 'IF NOT COALESCE(delivery_hours_open(NOW()), FALSE) THEN', 'IF NOT is_staff_order() AND NOT COALESCE(delivery_hours_open(NOW()), FALSE) THEN');
    END IF;

    v_def := pg_get_functiondef('pontox.create_table_qr_order(uuid,jsonb,text,text)'::regprocedure);
    IF v_def NOT LIKE '%is_staff_order()%' THEN
        IF v_def NOT LIKE '%    IF (SELECT count(*) FROM orders WHERE table_id = v_table.id AND source = ''QR''%' THEN RAISE EXCEPTION 'create_table_qr_order mudou'; END IF;
        v_def := replace(v_def, '    IF (SELECT count(*) FROM orders WHERE table_id = v_table.id AND source = ''QR''', '    IF NOT is_staff_order() AND (SELECT count(*) FROM orders WHERE table_id = v_table.id AND source = ''QR''');
        -- O cupom usa os dados de quando o pedido nasce: quem lançou e a observação precisam entrar já aqui
        FOR r IN SELECT * FROM (VALUES
            ('    v_notes := ''PEDIDO DO CLIENTE (QR DA MESA)'';', '    v_notes := ''PEDIDO DO CLIENTE (QR DA MESA)'';' || chr(10) ||
             '    IF is_staff_order() THEN' || chr(10) || '        v_uid := auth.uid();' || chr(10) ||
             '        v_notes := NULLIF(current_setting(''pontox.staff_note'', true), '''');' || chr(10) || '    END IF;'),
            ('v_key, v_uid, v_uid::TEXT, ''QR'')', 'v_key, v_uid, v_uid::TEXT, CASE WHEN is_staff_order() THEN ''STAFF'' ELSE ''QR'' END)')
        ) v(de, para) LOOP
            IF (length(v_def) - length(replace(v_def, r.de, ''))) / length(r.de) <> 1 THEN RAISE EXCEPTION 'create_table_qr_order mudou: %', left(r.de, 50); END IF;
            v_def := replace(v_def, r.de, r.para);
        END LOOP;
        EXECUTE v_def;
    END IF;
END $mig$;

CREATE OR REPLACE FUNCTION pontox.place_staff_order(p_order JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA']::app_role[]);
    v_key TEXT := p_order->>'idempotency_key';
    v_result JSONB;
    v_order orders;
BEGIN
    IF v_key IS NULL OR length(v_key) NOT BETWEEN 8 AND 64 THEN RAISE EXCEPTION 'Pedido inválido.'; END IF;
    PERFORM set_config('pontox.staff_order', '1', true);

    PERFORM set_config('pontox.staff_note', LEFT(TRIM(COALESCE(p_order->>'notes', '')), 300), true);

    IF p_order->>'order_type' = 'LOCAL' THEN
        v_result := create_local_order(p_order->'items', v_key, p_order->>'customer_name', p_order->>'phone', false);
        IF NOT COALESCE((v_result->>'duplicate')::BOOLEAN, false) THEN
            SELECT o.* INTO v_order FROM orders o JOIN restaurant_tables rt ON rt.id = o.table_id AND rt.number >= 900
             WHERE o.idempotency_key = 'qr:' || rt.id || ':' || v_key;
            -- create_local_order escreve "CARDÁPIO ·" na observação: volta a que a atendente digitou
            UPDATE orders SET notes = NULLIF(LEFT(TRIM(COALESCE(p_order->>'notes', '')), 300), '') WHERE id = v_order.id;
            UPDATE tabs SET opened_by = v_uid WHERE id = v_order.tab_id AND opened_at = NOW();
            INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
            VALUES (v_order.shift_id, v_uid, 'PEDIDO_LANCADO_PAINEL', 'orders', v_order.id::TEXT,
                    jsonb_build_object('order_type', 'LOCAL', 'order_number', v_order.order_number, 'total', v_result->'total'));
        END IF;
        v_result := v_result || jsonb_build_object('order_type', 'LOCAL', 'awaiting_payment', false);
    ELSE
        v_result := place_delivery_order(p_order);
        IF NOT COALESCE((v_result->>'duplicate')::BOOLEAN, false) THEN
            INSERT INTO audit_logs (user_id, action, entity_type, entity_id, new_data)
            VALUES (v_uid, 'PEDIDO_LANCADO_PAINEL', 'delivery_orders', v_result->>'id',
                    jsonb_build_object('order_type', v_result->>'order_type', 'order_number', v_result->'order_number', 'total', v_result->'total',
                                       'payment_method', p_order->>'payment_method', 'pix_received', COALESCE((p_order->>'pix_received')::BOOLEAN, false)));
        END IF;
    END IF;

    PERFORM set_config('pontox.staff_order', '', true);
    RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION pontox.place_staff_order(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.place_staff_order(JSONB) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT 'PEDIDO_PELO_PAINEL_OK' AS resultado;
