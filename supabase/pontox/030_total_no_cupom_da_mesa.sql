-- 030 (28/12, pedido do dono, SÓ no Sanduba): o cupom do pedido da mesa sai com o valor total daquele pedido.
-- Feito só no banco do Sanduba: o programa da impressora é o mesmo da Sabor da Carne e mudar ele atualizaria os
-- PCs das duas lojas (o dono mandou não mexer nela). O valor vai na observação do pedido, que já sai no fim do papel.
-- O total é o do pedido inteiro. Refrigerante e água do garçom não saem na lista da cozinha, mas entram no valor:
-- o papel diz "COM 2x Coca-Cola", senão a soma pareceria errada. O resto das duas funções é igual à 028.

CREATE OR REPLACE FUNCTION pontox.order_ticket_note(p_base text, p_orders jsonb, p_items jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT NULLIF(CONCAT_WS(' / ',
        -- Texto do próprio sistema não é recado para a cozinha (e o papel esconderia a linha inteira)
        CASE WHEN p_base ~* '^(PEDIDO DO CLIENTE|CARDÁPIO ·|CONSUMO LOCAL ·|CONSUMIR NO LOCAL)' THEN NULL ELSE NULLIF(TRIM(p_base), '') END,
        CASE WHEN t.total > 0 THEN 'VALOR TOTAL R$ ' || REPLACE(ROUND(t.total, 2)::TEXT, '.', ',') || COALESCE(' (COM ' || t.fora || ')', '') END), '')
      FROM (
        SELECT COALESCE(SUM(oi.unit_price * oi.quantity), 0) AS total,
               STRING_AGG(oi.quantity || 'x ' || oi.product_name, ', ' ORDER BY oi.created_at, oi.product_name)
                   FILTER (WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) i WHERE i->>'item_id' = oi.id::TEXT)) AS fora
          FROM order_items oi
         WHERE oi.order_id IN (SELECT o::UUID FROM jsonb_array_elements_text(p_orders) o)
           AND oi.status <> 'CANCELLED') t;
$function$;
-- Só as funções do sistema usam: ninguém consulta valor de pedido por aqui
REVOKE ALL ON FUNCTION pontox.order_ticket_note(text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pontox.trg_enqueue_order_prints()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    c_wait CONSTANT INTERVAL := INTERVAL '0 seconds'; -- sai na hora (pedido do dono, 28/12 à noite; era 40 s)
    c_max  CONSTANT INTERVAL := INTERVAL '50 seconds';
    v_table_number INT;
    v_customer TEXT;
    v_tab_notes TEXT;
    v_waiter TEXT;
    v_grill_items JSONB;
    v_kitchen_items JSONB;
    v_combined_notes TEXT;
    v_via TEXT := CASE WHEN NEW.idempotency_key LIKE 'qr:%' THEN 'cliente' ELSE 'equipe' END;
    v_job print_queue;
    v_job_id UUID;
    v_job_waiter TEXT;
    v_job_notes TEXT;
    v_note TEXT;
BEGIN
    IF NOT auto_print_enabled() THEN
        RETURN NULL;
    END IF;

    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = NEW.table_id;
    SELECT customer_name, notes INTO v_customer, v_tab_notes FROM tabs WHERE id = NEW.tab_id;
    SELECT name INTO v_waiter FROM profiles WHERE id = NEW.created_by;

    v_combined_notes := NULLIF(TRIM(COALESCE(NEW.notes, v_tab_notes, '')), '');

    -- 1. Itens da CHURRASQUEIRA (GRILL)
    SELECT jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity,
                                        'doneness', oi.doneness, 'notes', oi.notes) ORDER BY oi.created_at, oi.product_name)
      INTO v_grill_items
      FROM order_items oi
      LEFT JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = NEW.id
       AND oi.sector = 'GRILL'
       AND oi.status <> 'CANCELLED'
       AND p.type IS DISTINCT FROM 'BEBIDA';

    IF v_grill_items IS NOT NULL AND jsonb_array_length(v_grill_items) > 0 THEN
        PERFORM enqueue_print('ORDER', NEW.id, NEW.order_number, 'GRILL', 'SALAO', v_table_number, v_customer,
                              v_grill_items, jsonb_build_object('waiter', v_waiter, 'order_notes', v_combined_notes),
                              'ORD-' || NEW.id || '-GRILL');
    END IF;

    -- 2. Itens da COZINHA (KITCHEN): produtos da cozinha + espetos com acompanhamento + sucos
    SELECT jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', oi.quantity,
                                        'doneness', oi.doneness, 'notes', oi.notes,
                                        'item_id', oi.id) ORDER BY oi.created_at, oi.product_name)
      INTO v_kitchen_items
      FROM order_items oi
      LEFT JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = NEW.id
       AND oi.status <> 'CANCELLED'
       AND (
           -- Pedido feito sem garçom (QR da mesa, consumo no local): a bebida também sai no papel
           (NEW.idempotency_key LIKE 'qr:%' AND (oi.sector = 'BAR' OR p.type = 'BEBIDA'))
           OR
           -- Sucos saem na cozinha para preparo imediato (mesmo sendo cadastrados como bebida)
           oi.product_name ~* 'suco|refresco|jarra'
           OR p.name ~* 'suco|refresco|jarra'
           OR (
               p.type IS DISTINCT FROM 'BEBIDA'
               AND (
                   oi.sector = 'KITCHEN'
                   OR (oi.sector = 'GRILL' AND (
                       oi.product_name ~* 'acompanhamento'
                       OR oi.notes ~* '(?:arroz|bai[aã]o|pur[eê]|vinagrete|farofa|salada|mandioca|batata|fritas)'
                   ))
               )
           )
       );

    IF v_kitchen_items IS NULL OR jsonb_array_length(v_kitchen_items) = 0 THEN
        RETURN NULL;
    END IF;

    v_note := order_ticket_note(v_combined_notes, jsonb_build_array(NEW.id), v_kitchen_items);
    -- Pedido pelo QR da mesa: o papel reconhecia pela observação, que agora leva o valor
    IF v_via = 'cliente' AND COALESCE(v_table_number, 900) < 900 THEN v_waiter := 'pedido pelo celular do cliente'; END IF;

    -- Consumo local: um pedido só, sai na hora
    IF COALESCE(v_table_number, 900) >= 900 THEN
        PERFORM enqueue_print('ORDER', NEW.id, NEW.order_number, 'KITCHEN', 'SALAO', v_table_number, v_customer,
                              v_kitchen_items, jsonb_build_object('waiter', v_waiter, 'order_notes', v_note),
                              'ORD-' || NEW.id || '-KITCHEN');
        RETURN NULL;
    END IF;

    -- Papel desta mesa que a impressora ainda não pegou. Se ela pegar agora, o UPDATE dela trava a linha,
    -- esta busca espera e não acha mais nada: o envio novo vira outro papel, nunca se perde.
    SELECT * INTO v_job FROM print_queue
     WHERE status = 'PENDING' AND attempts = 0 AND kind = 'ORDER' AND origin = 'SALAO' AND sector = 'KITCHEN'
       AND NOT is_reprint
       AND table_number = v_table_number
       AND payload->>'tab_id' = NEW.tab_id::TEXT
       AND payload->>'via' = v_via
     ORDER BY created_at DESC LIMIT 1
     FOR UPDATE;

    IF FOUND THEN
        IF COALESCE(v_job.payload->'order_ids', '[]'::jsonb) ? NEW.id::TEXT THEN RETURN NULL; END IF;
        v_job_waiter := v_job.payload->>'waiter';
        v_job_notes := v_job.payload->>'base_note';
        v_job_notes := CASE WHEN v_combined_notes IS NULL OR v_combined_notes = ANY(string_to_array(v_job_notes, ' / ')) THEN v_job_notes
                            ELSE CONCAT_WS(' / ', v_job_notes, v_combined_notes) END;
        UPDATE print_queue
           SET items = v_job.items || v_kitchen_items,
               payload = v_job.payload || jsonb_build_object(
                   'order_ids', (v_job.payload->'order_ids') || to_jsonb(NEW.id::TEXT),
                   'waiter', CASE WHEN v_waiter IS NULL OR v_waiter = ANY(string_to_array(v_job_waiter, ' e ')) THEN v_job_waiter
                                  ELSE CONCAT_WS(' e ', v_job_waiter, v_waiter) END,
                   'base_note', v_job_notes,
                   'order_notes', order_ticket_note(v_job_notes, (v_job.payload->'order_ids') || to_jsonb(NEW.id::TEXT), v_job.items || v_kitchen_items)),
               next_attempt_at = LEAST(v_job.created_at + c_max, NOW() + c_wait)
         WHERE id = v_job.id;
        RETURN NULL;
    END IF;

    v_job_id := enqueue_print('ORDER', NEW.id, NEW.order_number, 'KITCHEN', 'SALAO', v_table_number, v_customer,
                              v_kitchen_items,
                              jsonb_build_object('waiter', v_waiter, 'order_notes', v_note, 'base_note', v_combined_notes, 'tab_id', NEW.tab_id,
                                                 'via', v_via, 'order_ids', jsonb_build_array(NEW.id)),
                              'ORD-' || NEW.id || '-KITCHEN');
    UPDATE print_queue SET next_attempt_at = NOW() + c_wait WHERE id = v_job_id;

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
    v_items JSONB;
    v_number INT;
BEGIN
    v_is_juice := NEW.product_name ~* 'suco|refresco|jarra';

    IF NEW.status <> 'CANCELLED' OR OLD.status = 'CANCELLED' OR OLD.status = 'DELIVERED' THEN
        RETURN NULL;
    END IF;

    -- O papel da mesa ainda não saiu: tira o item dele, a cozinha nem chega a ver
    SELECT * INTO v_job FROM print_queue
     WHERE status = 'PENDING' AND attempts = 0 AND kind = 'ORDER' AND NOT is_reprint
       AND payload->'order_ids' ? NEW.order_id::TEXT
       AND items @> jsonb_build_array(jsonb_build_object('item_id', NEW.id))
     ORDER BY created_at DESC LIMIT 1
     FOR UPDATE;
    IF FOUND THEN
        SELECT COALESCE(jsonb_agg(i.value ORDER BY i.ordinality), '[]'::jsonb) INTO v_items
          FROM jsonb_array_elements(v_job.items) WITH ORDINALITY i
         WHERE i.value->>'item_id' IS DISTINCT FROM NEW.id::TEXT;
        IF jsonb_array_length(v_items) = 0 THEN
            DELETE FROM print_queue WHERE id = v_job.id;
        ELSE
            UPDATE print_queue
               SET items = v_items,
                   payload = v_job.payload || jsonb_build_object('order_notes', order_ticket_note(v_job.payload->>'base_note', v_job.payload->'order_ids', v_items))
             WHERE id = v_job.id;
        END IF;
        RETURN NULL;
    END IF;

    -- Refrigerante cancelado antes de o papel sair: não está na lista, mas estava no valor
    UPDATE print_queue
       SET payload = payload || jsonb_build_object('order_notes', order_ticket_note(payload->>'base_note', payload->'order_ids', items))
     WHERE status = 'PENDING' AND attempts = 0 AND kind = 'ORDER' AND NOT is_reprint
       AND payload->'order_ids' ? NEW.order_id::TEXT;

    -- Bebidas prontas não imprimem cancelamento (nunca imprimiram pedido)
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
