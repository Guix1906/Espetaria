-- AINDA NÃO APLICADA (28/12). Depois de aplicar, ligar CAN_KEEP_OPEN em src/features/tables/CancelOrdersButton.tsx.
-- 034 (28/12, pedido do dono, SÓ no Sanduba): "Cancelar pedidos" cancela todos os itens da mesa de uma vez.
--  * Liberando a mesa: usa a void_tab_atomic que já existia.
--  * Deixando a mesa aberta (o cliente vai pedir de novo): cancel_tab_items, abaixo.
--  * Um papel só de cancelamento com todos os itens (antes saía um por item). Nada é apagado: fica na auditoria.

CREATE OR REPLACE FUNCTION pontox.cancel_tab_items(p_tab_id uuid, p_reason text, p_return_stock boolean DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    v_tab tabs;
    v_item RECORD;
    v_items INT := 0;
BEGIN
    IF COALESCE(TRIM(p_reason), '') = '' THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
    SELECT * INTO v_tab FROM tabs WHERE id = p_tab_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Comanda não encontrada.'; END IF;
    IF v_tab.status <> 'OPEN' THEN RAISE EXCEPTION 'Esta mesa já foi encerrada.'; END IF;
    IF EXISTS (SELECT 1 FROM payments WHERE tab_id = p_tab_id AND status = 'PAID') THEN
        RAISE EXCEPTION 'Esta mesa já tem pagamento. Cancele liberando a mesa, que o pagamento é estornado.';
    END IF;

    FOR v_item IN
        SELECT oi.id FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE o.tab_id = p_tab_id AND oi.status <> 'CANCELLED' ORDER BY oi.created_at, oi.id
    LOOP
        PERFORM cancel_order_item_atomic(v_item.id, p_reason, p_return_stock);
        v_items := v_items + 1;
    END LOOP;

    -- A conta que tinha sido pedida era a dos itens cancelados
    UPDATE tabs SET bill_requested_by = NULL, bill_requested_at = NULL, updated_by = v_uid::TEXT WHERE id = p_tab_id;
    UPDATE restaurant_tables SET status = 'OCUPADA', updated_by = v_uid::TEXT WHERE id = v_tab.table_id AND status = 'AGUARDANDO_CONTA';

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_tab.shift_id, v_uid, 'CANCELAR_PEDIDOS_MESA', 'tabs', p_tab_id::TEXT,
            jsonb_build_object('reason', p_reason, 'items_cancelled', v_items, 'returned_to_stock', p_return_stock));
    RETURN jsonb_build_object('tab_id', p_tab_id, 'items_cancelled', v_items);
END $function$;
REVOKE ALL ON FUNCTION pontox.cancel_tab_items(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.cancel_tab_items(uuid, text, boolean) TO authenticated, service_role;

/* Cancelados na mesma operação (mesmo now()) e na mesma mesa: entram no mesmo papel. */
DO $do$
DECLARE v_def TEXT; v_new TEXT;
BEGIN
    v_def := replace(pg_get_functiondef('pontox.trg_enqueue_item_cancel_print()'::regprocedure), E'\r', '');
    IF v_def NOT LIKE '%034%' THEN
        v_new := replace(v_def, E'    PERFORM enqueue_print(''CANCEL'', NEW.order_id,',
            E'    -- 034: cancelar a mesa inteira sai em um papel só\n'
            || E'    UPDATE print_queue\n'
            || E'       SET items = items || jsonb_build_array(jsonb_build_object(''name'', NEW.product_name, ''quantity'', NEW.quantity, ''doneness'', NEW.doneness, ''notes'', NEW.notes))\n'
            || E'     WHERE id = (SELECT id FROM print_queue WHERE kind = ''CANCEL'' AND origin = ''SALAO'' AND status = ''PENDING'' AND attempts = 0\n'
            || E'                    AND created_at = now() AND table_number = v_table_number AND sector = v_sector LIMIT 1);\n'
            || E'    IF FOUND THEN RETURN NULL; END IF;\n\n'
            || E'    PERFORM enqueue_print(''CANCEL'', NEW.order_id,');
        IF v_new = v_def THEN RAISE EXCEPTION '034: cupom de cancelamento diferente do esperado'; END IF;
        -- O papel que nem saiu é apagado no primeiro item: guarda (só nesta operação) quais pedidos a cozinha nunca viu
        v_def := v_new;
        v_new := replace(v_def, E'            DELETE FROM print_queue WHERE id = v_job.id;\n',
               E'            PERFORM set_config(''pontox.never_printed'', COALESCE(current_setting(''pontox.never_printed'', true), '''') || (v_job.payload->''order_ids'')::TEXT, true);\n'
            || E'            DELETE FROM print_queue WHERE id = v_job.id;\n');
        IF v_new = v_def THEN RAISE EXCEPTION '034: papel que nao saiu diferente do esperado'; END IF;
        v_def := v_new;
        v_new := replace(v_def, E'    IF v_never_printed OR OLD.status',
               E'    v_never_printed := v_never_printed OR position(NEW.order_id::TEXT IN COALESCE(current_setting(''pontox.never_printed'', true), '''')) > 0;\n'
            || E'    IF v_never_printed OR OLD.status');
        IF v_new = v_def THEN RAISE EXCEPTION '034: conferencia do papel diferente do esperado'; END IF;
        EXECUTE v_new;
    END IF;
END $do$;

NOTIFY pgrst, 'reload schema';
