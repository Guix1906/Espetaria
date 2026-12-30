-- 048 (30/12, pedido do dono, SÓ no Sanduba): cancelar a mesa (ou um item dela) sempre imprime o cupom de cancelamento.
--  * Antes não saía papel de refrigerante/água nem de item já entregue: mesa só de bebida era cancelada em silêncio.
--    Desde a 031 a bebida também sai no papel do pedido, então o cancelamento dela tem que sair igual.
--  * Continua sem papel: pedido que ainda não tinha saído da impressora (some da fila) e venda já fechada que é
--    desfeita pelo sistema (sem passar por cancel_order_item_atomic, que é quem grava o motivo).
--  * Tudo na COZINHA, a única impressora da loja, em um papel só por cancelamento (034).
-- Aplicada em 30/12. Pode rodar de novo.

CREATE OR REPLACE FUNCTION pontox.trg_enqueue_item_cancel_print()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_order RECORD;
    v_table_number INT;
    v_customer TEXT;
    v_reason TEXT;
    v_by_staff BOOLEAN;
    v_job print_queue;
    v_never_printed BOOLEAN := false;
    v_number INT;
BEGIN
    IF NEW.status <> 'CANCELLED' OR OLD.status = 'CANCELLED' THEN
        RETURN NULL;
    END IF;

    -- Papéis da mesa que ainda não saíram: refaz sem o item. Sem nada novo para preparar, o papel some
    FOR v_job IN
        SELECT * FROM print_queue
         WHERE status = 'PENDING' AND attempts = 0 AND kind = 'ORDER' AND NOT is_reprint
           AND payload ? 'order_ids' AND items @> jsonb_build_array(jsonb_build_object('item_id', NEW.id))
         ORDER BY created_at
         FOR UPDATE
    LOOP
        v_never_printed := v_never_printed OR v_job.payload->'order_ids' ? NEW.order_id::TEXT;
        IF EXISTS (SELECT 1 FROM order_items WHERE v_job.payload->'order_ids' ? order_id::TEXT AND status <> 'CANCELLED') THEN
            UPDATE print_queue
               SET items = tab_ticket_items((v_job.payload->>'tab_id')::UUID, v_job.payload->'order_ids'),
                   payload = v_job.payload || jsonb_build_object('waiter', with_tab_total(v_job.payload->>'base_waiter', (v_job.payload->>'tab_id')::UUID))
             WHERE id = v_job.id;
        ELSE
            PERFORM set_config('pontox.never_printed', COALESCE(current_setting('pontox.never_printed', true), '') || (v_job.payload->'order_ids')::TEXT, true);
            DELETE FROM print_queue WHERE id = v_job.id;
        END IF;
    END LOOP;
    -- A cozinha nem chegou a ver: não precisa de cupom de cancelamento
    v_never_printed := v_never_printed OR position(NEW.order_id::TEXT IN COALESCE(current_setting('pontox.never_printed', true), '')) > 0;
    IF v_never_printed THEN
        RETURN NULL;
    END IF;

    SELECT notes, created_at = now() INTO v_reason, v_by_staff FROM order_item_status_history
     WHERE order_item_id = NEW.id AND to_status = 'CANCELLED' ORDER BY created_at DESC LIMIT 1;
    -- Item já entregue só imprime quando alguém cancelou agora (não quando o sistema desfaz uma venda fechada)
    IF OLD.status = 'DELIVERED' AND NOT COALESCE(v_by_staff, false) THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_order FROM orders WHERE id = NEW.order_id;
    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = v_order.table_id;
    -- Consumo local não tem número de mesa no papel: vai o nome do cliente
    IF v_table_number >= 900 THEN
        SELECT customer_name INTO v_customer FROM tabs WHERE id = v_order.tab_id;
    END IF;
    -- Pedidos juntos no mesmo papel levam o número do primeiro: o cancelamento usa esse mesmo número
    SELECT order_number INTO v_number FROM print_queue
     WHERE kind = 'ORDER' AND NOT is_reprint AND payload->'order_ids' ? NEW.order_id::TEXT
     ORDER BY created_at DESC LIMIT 1;

    -- 034: cancelar a mesa inteira sai em um papel só
    UPDATE print_queue
       SET items = items || jsonb_build_array(jsonb_build_object('name', NEW.product_name, 'quantity', NEW.quantity, 'doneness', NEW.doneness, 'notes', NEW.notes))
     WHERE id = (SELECT id FROM print_queue WHERE kind = 'CANCEL' AND origin = 'SALAO' AND status = 'PENDING' AND attempts = 0
                    AND created_at = now() AND table_number = v_table_number AND sector = 'KITCHEN' LIMIT 1);
    IF FOUND THEN RETURN NULL; END IF;

    PERFORM enqueue_print('CANCEL', NEW.order_id, COALESCE(v_number, v_order.order_number), 'KITCHEN', 'SALAO', v_table_number, v_customer,
                          jsonb_build_array(jsonb_build_object('name', NEW.product_name, 'quantity', NEW.quantity,
                                                               'doneness', NEW.doneness, 'notes', NEW.notes)),
                          jsonb_build_object('reason', v_reason, 'previous_status', OLD.status),
                          'CANCEL-' || NEW.id);
    RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION pontox.trg_enqueue_item_cancel_print() FROM PUBLIC, anon, authenticated;
