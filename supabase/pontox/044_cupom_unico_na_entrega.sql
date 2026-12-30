-- Aplicada em 30/12/2026.
-- Sanduba do Del (só o schema pontox). Pedido do dono, 29/12: entrega e retirada (cardápio digital ou lançadas no painel)
-- soltam UM cupom só, o completo. O papel separado da cozinha deixa de ser criado; o completo leva os itens em destaque
-- (printer-bridge, brandedCustomerTicket). Mesa, consumo no local e cancelamento não mudam.

-- 1. Pedido novo (ou pagamento confirmado): só o completo
CREATE OR REPLACE FUNCTION pontox.enqueue_delivery_production(p_order_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_order delivery_orders;
BEGIN
    IF NOT auto_print_enabled() THEN RETURN; END IF;
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id;
    IF NOT FOUND THEN RETURN; END IF;
    PERFORM enqueue_print('DELIVERY_SUMMARY', v_order.id, v_order.order_number, 'NONE', 'DELIVERY', NULL, v_order.customer_name,
                          (SELECT jsonb_agg(jsonb_build_object('name', product_name, 'quantity', quantity, 'doneness', doneness,
                                                               'notes', notes, 'unit_price', unit_price) ORDER BY product_name)
                             FROM delivery_order_items WHERE delivery_order_id = v_order.id),
                          to_jsonb(v_order) - 'shift_id' - 'version' - 'idempotency_key' - 'pix_qr_code',
                          'DLV-' || v_order.id || '-SUMMARY');
END;
$function$;

-- 2. Reimprimir e pedido alterado: sempre o completo, com NOVO / ERAM 2, AGORA 1 na observação do item e o que mudou em cima.
--    p_what continua aceito (telas abertas na versão antiga ainda mandam ALL ou KITCHEN), mas o papel é um só.
CREATE OR REPLACE FUNCTION pontox.enqueue_delivery_copy(p_order_id uuid, p_what text, p_reprint boolean, p_reason text, p_marks jsonb DEFAULT '{}'::jsonb)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_order delivery_orders;
BEGIN
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id;
    PERFORM enqueue_print('DELIVERY_SUMMARY', v_order.id, v_order.order_number, 'NONE', 'DELIVERY', NULL, v_order.customer_name,
        (SELECT jsonb_agg(jsonb_build_object('name', product_name, 'quantity', quantity, 'doneness', doneness,
                    'notes', NULLIF(CONCAT_WS(' - ', p_marks->>(id::TEXT), notes), ''), 'unit_price', unit_price)
                    ORDER BY NOT (p_marks ? id::TEXT), product_name)
           FROM delivery_order_items WHERE delivery_order_id = v_order.id),
        to_jsonb(v_order) - 'shift_id' - 'version' - 'idempotency_key' - 'pix_qr_code',
        'DLV-' || p_order_id || '-' || gen_random_uuid() || '-SUMMARY', p_reprint, CASE WHEN p_reprint THEN p_reason END);
END;
$function$;

-- 3. Edição: a conta de "já saiu papel?" olhava só o cupom da cozinha, que não existe mais
DO $do$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.edit_delivery_order(uuid, integer, jsonb)'::regprocedure);
    v_from INT := position('        v_kitchen_waiting := false;' IN v_def);
    v_mark TEXT := '''PEDIDO ALTERADO: vale este papel'');' || E'\n    END IF;';
    v_to INT := position(v_mark IN v_def);
BEGIN
    IF v_from = 0 OR v_to = 0 OR v_to < v_from THEN
        IF v_def LIKE '%v_kitchen_waiting := EXISTS%' THEN RETURN; END IF; -- já aplicada
        RAISE EXCEPTION '044: edit_delivery_order diferente do esperado';
    END IF;
    v_def := substr(v_def, 1, v_from - 1) || $new$        DELETE FROM print_queue WHERE order_id = p_order_id AND origin = 'DELIVERY' AND status = 'PENDING' AND kind IN ('ORDER', 'DELIVERY_SUMMARY');
        -- Já saiu papel deste pedido? ('DISPENSADO' = não chegou a virar papel)
        v_kitchen_waiting := EXISTS (SELECT 1 FROM print_queue WHERE order_id = p_order_id AND origin = 'DELIVERY' AND kind IN ('ORDER', 'DELIVERY_SUMMARY') AND printer IS DISTINCT FROM 'DISPENSADO');
        IF v_removed <> '[]' AND v_kitchen_waiting THEN
            PERFORM enqueue_print('CANCEL', p_order_id, v_new.order_number, 'KITCHEN', 'DELIVERY', NULL, v_new.customer_name, v_removed,
                                  jsonb_build_object('reason', 'SÓ ISTO SAIU. O resto do pedido continua', 'order_type', v_new.order_type),
                                  'DLV-EDIT-CANCEL-' || p_order_id || '-' || v_new.version);
        END IF;
        PERFORM enqueue_delivery_copy(p_order_id, 'CUSTOMER', v_kitchen_waiting, 'PEDIDO ALTERADO: vale este papel', CASE WHEN v_kitchen_waiting THEN v_marks ELSE '{}' END);
    END IF;$new$ || substr(v_def, v_to + length(v_mark));
    EXECUTE v_def;
END;
$do$;

REVOKE ALL ON FUNCTION pontox.enqueue_delivery_production(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.enqueue_delivery_copy(uuid, text, boolean, text, jsonb) FROM PUBLIC, anon, authenticated;
