-- 031 (28/12, pedido do dono, SÓ no Sanduba, só no banco): todo pedido lançado na mesa sai no papel, e o que
-- for lançado depois reimprime a mesa inteira, com o total.
--  * O papel é montado sempre do zero (tab_ticket_items): primeiro o que acabou de ser pedido, depois o que já
--    tinha saído antes, com "JÁ PEDIDO ANTES", para a cozinha não preparar de novo.
--  * Refrigerante e água entram na lista (antes ficavam de fora e pedido só de bebida não imprimia; regra de 27/12).
--  * VALOR TOTAL = tudo o que está no papel. O número é o do pedido novo.
-- payload.order_ids = pedidos NOVOS deste papel. Vale também para o consumo local (mesas 900+).
-- Substitui as funções da 030.

CREATE OR REPLACE FUNCTION pontox.tab_ticket_items(p_tab uuid, p_new jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', oi.product_name, 'quantity', oi.quantity, 'doneness', oi.doneness, 'item_id', oi.id,
               'notes', CASE WHEN p_new ? o.id::TEXT THEN oi.notes ELSE CONCAT_WS(' - ', 'JÁ PEDIDO ANTES', NULLIF(TRIM(oi.notes), '')) END)
               ORDER BY NOT (p_new ? o.id::TEXT), oi.created_at, oi.product_name), '[]'::jsonb)
      FROM orders o JOIN order_items oi ON oi.order_id = o.id
     WHERE o.tab_id = p_tab AND oi.status <> 'CANCELLED';
$function$;

CREATE OR REPLACE FUNCTION pontox.with_tab_total(p_text text, p_tab uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT CASE WHEN t.total > 0 THEN COALESCE(p_text, '') || E'\nVALOR TOTAL R$ ' || REPLACE(ROUND(t.total, 2)::TEXT, '.', ',') ELSE p_text END
      FROM (SELECT COALESCE(SUM(oi.unit_price * oi.quantity), 0) AS total
              FROM orders o JOIN order_items oi ON oi.order_id = o.id
             WHERE o.tab_id = p_tab AND oi.status <> 'CANCELLED') t;
$function$;

-- Só as funções do sistema usam
REVOKE ALL ON FUNCTION pontox.tab_ticket_items(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.with_tab_total(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pontox.trg_enqueue_order_prints()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_table_number INT;
    v_customer TEXT;
    v_tab_notes TEXT;
    v_waiter TEXT;
    v_notes TEXT;
    v_via TEXT := CASE WHEN NEW.idempotency_key LIKE 'qr:%' THEN 'cliente' ELSE 'equipe' END;
    v_job print_queue;
    v_ids JSONB;
BEGIN
    IF NOT auto_print_enabled() THEN
        RETURN NULL;
    END IF;

    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = NEW.table_id;
    SELECT customer_name, notes INTO v_customer, v_tab_notes FROM tabs WHERE id = NEW.tab_id;
    SELECT name INTO v_waiter FROM profiles WHERE id = NEW.created_by;
    v_notes := NULLIF(TRIM(COALESCE(NEW.notes, v_tab_notes, '')), '');

    -- Pedido vazio ou já todo cancelado: não há o que imprimir
    IF NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = NEW.id AND status <> 'CANCELLED') THEN
        RETURN NULL;
    END IF;

    -- Consumo local: o papel não mostra garçom, o valor vai embaixo do nome do cliente
    IF COALESCE(v_table_number, 900) >= 900 THEN
        PERFORM enqueue_print('ORDER', NEW.id, NEW.order_number, 'KITCHEN', 'SALAO', v_table_number,
                              with_tab_total(COALESCE(v_customer, 'Cliente'), NEW.tab_id),
                              tab_ticket_items(NEW.tab_id, jsonb_build_array(NEW.id)),
                              jsonb_build_object('waiter', v_waiter, 'order_notes', v_notes),
                              'ORD-' || NEW.id || '-KITCHEN');
        RETURN NULL;
    END IF;

    -- Pedido pelo QR da mesa: o papel mostraria outra frase no lugar do garçom e o valor não sairia
    IF v_via = 'cliente' THEN
        v_waiter := 'pedido pelo celular do cliente';
        IF v_notes ~* '^(PEDIDO DO CLIENTE|CARDÁPIO ·)' THEN v_notes := NULL; END IF;
    END IF;

    -- Papel desta mesa que a impressora ainda não pegou (parada ou sem internet): junta. Se ela pegar agora, a
    -- busca espera e não acha mais nada: o envio novo vira outro papel, nunca se perde.
    SELECT * INTO v_job FROM print_queue
     WHERE status = 'PENDING' AND attempts = 0 AND kind = 'ORDER' AND origin = 'SALAO' AND sector = 'KITCHEN'
       AND NOT is_reprint
       AND payload->>'tab_id' = NEW.tab_id::TEXT
       AND payload->>'via' = v_via
     ORDER BY created_at DESC LIMIT 1
     FOR UPDATE;

    IF FOUND THEN
        IF v_job.payload->'order_ids' ? NEW.id::TEXT THEN RETURN NULL; END IF;
        v_ids := (v_job.payload->'order_ids') || to_jsonb(NEW.id::TEXT);
        IF v_waiter IS NULL OR v_waiter = ANY(string_to_array(v_job.payload->>'base_waiter', ' e ')) THEN
            v_waiter := v_job.payload->>'base_waiter';
        ELSE
            v_waiter := CONCAT_WS(' e ', v_job.payload->>'base_waiter', v_waiter);
        END IF;
        IF v_notes IS NULL OR v_notes = ANY(string_to_array(v_job.payload->>'order_notes', ' / ')) THEN
            v_notes := v_job.payload->>'order_notes';
        ELSE
            v_notes := CONCAT_WS(' / ', v_job.payload->>'order_notes', v_notes);
        END IF;
        UPDATE print_queue
           SET items = tab_ticket_items(NEW.tab_id, v_ids),
               payload = v_job.payload || jsonb_build_object('order_ids', v_ids, 'base_waiter', v_waiter,
                                                             'waiter', with_tab_total(v_waiter, NEW.tab_id), 'order_notes', v_notes)
         WHERE id = v_job.id;
        RETURN NULL;
    END IF;

    PERFORM enqueue_print('ORDER', NEW.id, NEW.order_number, 'KITCHEN', 'SALAO', v_table_number, v_customer,
                          tab_ticket_items(NEW.tab_id, jsonb_build_array(NEW.id)),
                          jsonb_build_object('waiter', with_tab_total(v_waiter, NEW.tab_id), 'base_waiter', v_waiter,
                                             'order_notes', v_notes, 'tab_id', NEW.tab_id, 'via', v_via,
                                             'order_ids', jsonb_build_array(NEW.id)),
                          'ORD-' || NEW.id || '-KITCHEN');
    RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION pontox.trg_enqueue_item_cancel_print()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_order RECORD;
    v_table_number INT;
    v_reason TEXT;
    v_is_juice BOOLEAN;
    v_sector production_sector;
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
            DELETE FROM print_queue WHERE id = v_job.id;
        END IF;
    END LOOP;
    -- A cozinha nem chegou a ver: não precisa de cupom de cancelamento
    IF v_never_printed OR OLD.status = 'DELIVERED' THEN
        RETURN NULL;
    END IF;

    v_is_juice := NEW.product_name ~* 'suco|refresco|jarra';

    -- Refrigerante e água saem do balcão, ninguém prepara: não imprimem cancelamento
    IF NOT v_is_juice AND (NEW.sector IN ('NONE', 'BAR') OR EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND type = 'BEBIDA')) THEN
        RETURN NULL;
    END IF;

    v_sector := CASE WHEN v_is_juice THEN 'KITCHEN'::production_sector ELSE NEW.sector END;

    SELECT * INTO v_order FROM orders WHERE id = NEW.order_id;
    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = v_order.table_id;
    SELECT notes INTO v_reason FROM order_item_status_history
     WHERE order_item_id = NEW.id AND to_status = 'CANCELLED' ORDER BY created_at DESC LIMIT 1;
    -- Pedidos juntos no mesmo papel levam o número do primeiro: o cancelamento usa esse mesmo número
    SELECT order_number INTO v_number FROM print_queue
     WHERE kind = 'ORDER' AND NOT is_reprint AND payload->'order_ids' ? NEW.order_id::TEXT
     ORDER BY created_at DESC LIMIT 1;

    PERFORM enqueue_print('CANCEL', NEW.order_id, COALESCE(v_number, v_order.order_number), v_sector, 'SALAO', v_table_number, NULL,
                          jsonb_build_array(jsonb_build_object('name', NEW.product_name, 'quantity', NEW.quantity,
                                                               'doneness', NEW.doneness, 'notes', NEW.notes)),
                          jsonb_build_object('reason', v_reason, 'previous_status', OLD.status),
                          'CANCEL-' || NEW.id);
    RETURN NULL;
END;
$function$;

DROP FUNCTION IF EXISTS pontox.with_order_total(text, jsonb);
