-- 042 (29/12, pedido do dono, SÓ no Sanduba): reimprimir e editar o pedido que está em produção.
--  * reprint_delivery_order: 2ª via do cupom da cozinha, do cliente ou dos dois.
--  * edit_delivery_order: muda itens, cliente, endereço, entrega/retirada e pagamento. O preço é sempre do banco:
--    item que continua mantém o valor combinado; item novo usa o preço de hoje. Só antes de o pedido ficar pronto.
--    Pedido já pago não muda de valor. A cozinha recebe o pedido inteiro corrigido e, do que saiu, um CANCELADO.
--  * reprint_table_production: a 2ª via da mesa sai igual ao cupom normal (tudo da mesa e o total).

CREATE OR REPLACE FUNCTION pontox.enqueue_delivery_copy(p_order_id uuid, p_what text, p_reprint boolean, p_reason text, p_marks jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_order delivery_orders;
    v_key TEXT := 'DLV-' || p_order_id || '-' || gen_random_uuid();
BEGIN
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id;
    -- Um papel só, com o pedido inteiro (na 2ª via o programa da impressora não junta os setores sozinho)
    IF p_what IN ('ALL', 'KITCHEN') THEN
        PERFORM enqueue_print('ORDER', v_order.id, v_order.order_number, 'KITCHEN', 'DELIVERY', NULL, v_order.customer_name,
            (SELECT jsonb_agg(jsonb_build_object('name', product_name, 'quantity', quantity, 'doneness', doneness,
                        'notes', NULLIF(CONCAT_WS(' - ', p_marks->>(id::TEXT), notes), '')) ORDER BY NOT (p_marks ? id::TEXT), product_name)
               FROM delivery_order_items WHERE delivery_order_id = v_order.id),
            jsonb_build_object('neighborhood', v_order.address_neighborhood, 'order_type', v_order.order_type),
            v_key || '-KITCHEN', p_reprint, CASE WHEN p_reprint THEN p_reason END);
    END IF;
    IF p_what IN ('ALL', 'CUSTOMER') THEN
        PERFORM enqueue_print('DELIVERY_SUMMARY', v_order.id, v_order.order_number, 'NONE', 'DELIVERY', NULL, v_order.customer_name,
            (SELECT jsonb_agg(jsonb_build_object('name', product_name, 'quantity', quantity, 'doneness', doneness, 'notes', notes,
                        'unit_price', unit_price) ORDER BY product_name)
               FROM delivery_order_items WHERE delivery_order_id = v_order.id),
            to_jsonb(v_order) - 'shift_id' - 'version' - 'idempotency_key' - 'pix_qr_code',
            v_key || '-SUMMARY', p_reprint, CASE WHEN p_reprint THEN p_reason END);
    END IF;
END;
$function$;
REVOKE ALL ON FUNCTION pontox.enqueue_delivery_copy(uuid, text, boolean, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION pontox.reprint_delivery_order(p_order_id uuid, p_what text DEFAULT 'ALL')
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA']::app_role[]);
    v_order delivery_orders;
BEGIN
    IF p_what IS NULL OR p_what NOT IN ('ALL', 'KITCHEN', 'CUSTOMER') THEN RAISE EXCEPTION 'Escolha qual cupom reimprimir.'; END IF;
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
    IF v_order.status = 'CANCELLED' THEN RAISE EXCEPTION 'Este pedido foi cancelado.'; END IF;
    IF v_order.status = 'AWAITING_PAYMENT' THEN RAISE EXCEPTION 'Este pedido ainda espera o pagamento: o cupom sai quando for pago.'; END IF;
    PERFORM enqueue_delivery_copy(p_order_id, p_what, true, 'Reimpresso pelo sistema');
    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_order.shift_id, v_uid, 'REIMPRIMIR_DELIVERY', 'delivery_orders', p_order_id::TEXT,
            jsonb_build_object('order_number', v_order.order_number, 'what', p_what));
END;
$function$;
REVOKE ALL ON FUNCTION pontox.reprint_delivery_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.reprint_delivery_order(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION pontox.edit_delivery_order(p_order_id uuid, p_version integer, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA']::app_role[]);
    v_old delivery_orders;
    v_new delivery_orders;
    v_item JSONB;
    v_line delivery_order_items;
    v_product RECORD;
    v_before JSONB;
    v_after JSONB;
    v_qty INT;
    v_doneness meat_doneness;
    v_notes TEXT;
    v_id UUID;
    v_keep UUID[];
    v_marks JSONB := '{}';
    v_removed JSONB := '[]';
    v_items_changed BOOLEAN;
    v_kitchen_waiting BOOLEAN;
    v_type TEXT := CASE WHEN p_changes->>'order_type' = 'PICKUP' THEN 'PICKUP' ELSE 'DELIVERY' END;
    v_name TEXT := LEFT(TRIM(COALESCE(p_changes->>'customer_name', '')), 80);
    v_phone TEXT := regexp_replace(COALESCE(p_changes->>'phone', ''), '\D', '', 'g');
    v_street TEXT := LEFT(TRIM(COALESCE(p_changes->>'address_street', '')), 120);
    v_number TEXT := LEFT(TRIM(COALESCE(p_changes->>'address_number', '')), 20);
    v_zone TEXT := TRIM(COALESCE(p_changes->>'address_neighborhood', ''));
    v_payment TEXT := p_changes->>'payment_method';
    v_received BOOLEAN := COALESCE((p_changes->>'pix_received')::BOOLEAN, false);
    v_change NUMERIC(10, 2) := NULLIF(p_changes->>'cash_change_for', '')::NUMERIC;
    v_fee NUMERIC(10, 2);
    v_subtotal NUMERIC(10, 2);
    v_total NUMERIC(10, 2);
    v_min NUMERIC := COALESCE((SELECT min_delivery_order FROM restaurant_settings LIMIT 1), 0);
    v_moved BOOLEAN;
    r RECORD;
BEGIN
    SELECT * INTO v_old FROM delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
    IF v_old.status NOT IN ('PENDING', 'CONFIRMED', 'PREPARING') THEN
        RAISE EXCEPTION 'Este pedido não está mais em produção e não pode ser editado.';
    END IF;
    IF v_old.version IS DISTINCT FROM p_version THEN
        RAISE EXCEPTION 'Este pedido mudou enquanto você editava, ou a sua alteração já entrou. Feche, confira o pedido e edite de novo se precisar.';
    END IF;

    -- Dados do cliente
    IF length(v_name) < 2 THEN RAISE EXCEPTION 'Informe o nome do cliente.'; END IF;
    IF length(v_phone) < 10 OR length(v_phone) > 13 THEN RAISE EXCEPTION 'Informe um telefone com DDD válido.'; END IF;
    -- "55" na frente não é outro número
    IF regexp_replace(v_phone, '^55(?=\d{10,11}$)', '') = regexp_replace(regexp_replace(v_old.phone, '\D', '', 'g'), '^55(?=\d{10,11}$)', '') THEN
        v_phone := v_old.phone;
    ELSIF v_old.cashback_used > 0 THEN
        RAISE EXCEPTION 'Este pedido usou o cashback do cliente: o WhatsApp não pode mudar.';
    END IF;
    IF v_type = 'PICKUP' THEN
        v_fee := 0; v_street := ''; v_number := ''; v_zone := '';
    ELSE
        IF length(v_street) < 3 OR length(v_number) < 1 THEN RAISE EXCEPTION 'Informe o endereço completo.'; END IF;
        IF v_old.order_type = 'DELIVERY' AND v_zone = v_old.address_neighborhood THEN
            v_fee := v_old.delivery_fee; -- mesmo bairro: vale a taxa combinada
        ELSE
            SELECT fee INTO v_fee FROM delivery_zones WHERE name = v_zone AND active;
            IF v_fee IS NULL THEN RAISE EXCEPTION 'Bairro não atendido. Selecione um bairro da lista.'; END IF;
        END IF;
    END IF;

    -- Itens: o que veio com id continua com o nome e o preço do pedido; sem id, entra pelo preço de hoje
    IF jsonb_typeof(p_changes->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes->'items') = 0 THEN
        RAISE EXCEPTION 'O pedido precisa ter pelo menos um item. Para tirar tudo, cancele o pedido.';
    END IF;
    IF jsonb_array_length(p_changes->'items') > 40 THEN RAISE EXCEPTION 'Pedido com itens demais.'; END IF;
    SELECT jsonb_agg(to_jsonb(i) ORDER BY i.product_name) INTO v_before FROM delivery_order_items i WHERE i.delivery_order_id = p_order_id;
    SELECT COALESCE(array_agg((x->>'id')::UUID), '{}') INTO v_keep FROM jsonb_array_elements(p_changes->'items') x WHERE x->>'id' IS NOT NULL;
    IF cardinality(v_keep) <> (SELECT COUNT(*) FROM delivery_order_items WHERE delivery_order_id = p_order_id AND id = ANY (v_keep)) THEN
        RAISE EXCEPTION 'Um item deste pedido mudou. Feche e abra o pedido de novo.';
    END IF;

    FOR v_line IN SELECT * FROM delivery_order_items WHERE delivery_order_id = p_order_id AND NOT (id = ANY (v_keep)) LOOP
        v_removed := v_removed || jsonb_build_object('name', v_line.product_name, 'quantity', v_line.quantity, 'doneness', v_line.doneness, 'notes', v_line.notes);
    END LOOP;
    DELETE FROM delivery_order_items WHERE delivery_order_id = p_order_id AND NOT (id = ANY (v_keep));

    -- Primeiro os que continuam, depois os novos (o limite de unidades conta o que já está no pedido)
    FOR v_item IN SELECT x FROM jsonb_array_elements(p_changes->'items') x ORDER BY (x->>'id') IS NULL LOOP
        v_qty := (v_item->>'quantity')::INT;
        IF v_qty IS NULL OR v_qty < 1 OR v_qty > 50 THEN RAISE EXCEPTION 'Quantidade inválida.'; END IF;
        v_notes := NULLIF(LEFT(TRIM(COALESCE(v_item->>'notes', '')), 140), '');

        IF v_item->>'id' IS NOT NULL THEN
            SELECT * INTO v_line FROM delivery_order_items WHERE id = (v_item->>'id')::UUID;
            v_doneness := (v_item->>'doneness')::meat_doneness;
            IF v_qty < v_line.quantity THEN
                v_removed := v_removed || jsonb_build_object('name', v_line.product_name, 'quantity', v_line.quantity - v_qty, 'doneness', v_line.doneness, 'notes', v_line.notes);
            END IF;
            IF v_qty <> v_line.quantity THEN
                v_marks := v_marks || jsonb_build_object(v_line.id::TEXT, 'ERAM ' || v_line.quantity || ', AGORA ' || v_qty);
            ELSIF v_doneness IS DISTINCT FROM v_line.doneness OR v_notes IS DISTINCT FROM v_line.notes THEN
                v_marks := v_marks || jsonb_build_object(v_line.id::TEXT, 'MUDOU');
            END IF;
            UPDATE delivery_order_items SET quantity = v_qty, doneness = v_doneness, notes = v_notes WHERE id = v_line.id;
        ELSE
            SELECT * INTO v_product FROM products WHERE id = (v_item->>'product_id')::UUID AND active;
            IF NOT FOUND THEN RAISE EXCEPTION 'Um dos produtos não está mais disponível.'; END IF;
            IF NOT v_product.tracks_stock AND NOT v_product.available THEN RAISE EXCEPTION 'Produto "%" indisponível no momento.', v_product.name; END IF;
            v_doneness := CASE WHEN v_product.allows_doneness THEN (v_item->>'doneness')::meat_doneness END;
            IF jsonb_typeof(v_item->'pizza') = 'object' THEN
                v_product.price := (pizza_item(v_product.id, v_item->'pizza')->>'price')::NUMERIC;
                v_product.name := pizza_item(v_product.id, v_item->'pizza')->>'name';
            END IF;
            IF jsonb_typeof(v_item->'extras') = 'array' AND v_item->'extras' <> '[]'::JSONB THEN
                v_product.price := v_product.price + (extras_item(v_product.id, v_item->'extras')->>'price')::NUMERIC;
                v_product.name := v_product.name || (extras_item(v_product.id, v_item->'extras')->>'label');
            END IF;
            INSERT INTO delivery_order_items (delivery_order_id, product_id, product_name, unit_price, quantity, doneness, notes, sector)
            VALUES (p_order_id, v_product.id, v_product.name, v_product.price, v_qty, v_doneness, v_notes, v_product.sector)
            RETURNING id INTO v_id;
            v_marks := v_marks || jsonb_build_object(v_id::TEXT, 'NOVO');
        END IF;
    END LOOP;
    IF (SELECT SUM(quantity) FROM delivery_order_items WHERE delivery_order_id = p_order_id) > 60 THEN
        RAISE EXCEPTION 'Pedido acima do limite de 60 unidades.';
    END IF;
    v_items_changed := v_marks <> '{}' OR v_removed <> '[]';

    -- Estoque contado: baixa ou devolve só a diferença
    FOR r IN
        SELECT p.id, p.name, SUM(q)::INT AS diff FROM (
            SELECT product_id, quantity AS q FROM delivery_order_items WHERE delivery_order_id = p_order_id
            UNION ALL
            SELECT (b->>'product_id')::UUID, -(b->>'quantity')::INT FROM jsonb_array_elements(v_before) b) d
          JOIN products p ON p.id = d.product_id WHERE p.tracks_stock GROUP BY p.id, p.name HAVING SUM(q) <> 0
    LOOP
        IF r.diff > 0 THEN
            PERFORM consume_stock_for_sale(v_old.shift_id, r.id, r.diff, v_uid, p_order_id, 'Edição do pedido #' || v_old.order_number);
        ELSE
            INSERT INTO stock_movements (shift_id, product_id, quantity, movement_type, previous_balance, new_balance, order_id, reason, user_id)
            SELECT v_old.shift_id, r.id, -r.diff, 'CANCELAMENTO_RETORNO', current_quantity, current_quantity - r.diff, p_order_id,
                   'Edição do pedido #' || v_old.order_number, v_uid
              FROM daily_prep_stock WHERE shift_id = v_old.shift_id AND product_id = r.id;
            UPDATE daily_prep_stock SET current_quantity = current_quantity - r.diff, consumed_quantity = GREATEST(0, consumed_quantity + r.diff), is_exhausted = false
             WHERE shift_id = v_old.shift_id AND product_id = r.id;
            UPDATE products SET available = true WHERE id = r.id;
        END IF;
    END LOOP;

    -- Valores
    SELECT SUM(unit_price * quantity) INTO v_subtotal FROM delivery_order_items WHERE delivery_order_id = p_order_id;
    IF v_type = 'DELIVERY' AND v_subtotal < v_min AND (v_subtotal < v_old.subtotal OR v_old.order_type <> 'DELIVERY') THEN
        RAISE EXCEPTION 'O pedido mínimo para entrega é de R$ %, sem contar a taxa.', replace(ROUND(v_min, 2)::TEXT, '.', ',');
    END IF;
    IF v_old.cashback_used > 0 AND v_subtotal - v_old.cashback_used < 1 THEN
        RAISE EXCEPTION 'O cashback usado (R$ %) ficou maior que os itens. Cancele o pedido e lance de novo.', replace(v_old.cashback_used::TEXT, '.', ',');
    END IF;
    v_total := v_subtotal + v_fee - v_old.cashback_used;

    IF v_old.paid_at IS NOT NULL THEN
        IF v_total <> v_old.total THEN
            RAISE EXCEPTION 'Este pedido já está pago (R$ %) e ficaria em R$ %. Para acrescentar, lance outro pedido; para diminuir, cancele, devolva o valor e lance de novo.',
                replace(v_old.total::TEXT, '.', ','), replace(v_total::TEXT, '.', ',');
        END IF;
        v_payment := v_old.payment_method; v_change := v_old.cash_change_for; v_received := false;
    ELSE
        IF v_payment IS NULL OR v_payment NOT IN ('PIX', 'DINHEIRO', 'CARTAO_ENTREGA') THEN RAISE EXCEPTION 'Forma de pagamento inválida.'; END IF;
        IF v_payment = 'PIX' AND NOT v_received AND v_old.payment_method <> 'PIX' THEN RAISE EXCEPTION 'Confira o comprovante antes de mudar para PIX.'; END IF;
        v_received := v_received AND v_payment = 'PIX';
        v_change := CASE WHEN v_payment = 'DINHEIRO' THEN v_change END;
        IF v_change < v_total THEN RAISE EXCEPTION 'O troco precisa ser para um valor maior que o total.'; END IF;
    END IF;

    UPDATE delivery_orders SET
        order_type = v_type, customer_name = v_name, phone = v_phone,
        address_street = v_street, address_number = v_number, address_neighborhood = v_zone,
        address_complement = CASE WHEN v_type = 'DELIVERY' THEN NULLIF(LEFT(TRIM(COALESCE(p_changes->>'address_complement', '')), 80), '') END,
        address_reference = CASE WHEN v_type = 'DELIVERY' THEN NULLIF(LEFT(TRIM(COALESCE(p_changes->>'address_reference', '')), 120), '') END,
        notes = NULLIF(LEFT(TRIM(COALESCE(p_changes->>'notes', '')), 300), ''),
        delivery_fee = v_fee, subtotal = v_subtotal, total = v_total,
        payment_method = v_payment, cash_change_for = v_change,
        paid_at = CASE WHEN v_received THEN NOW() ELSE paid_at END, paid_by = CASE WHEN v_received THEN v_uid ELSE paid_by END,
        updated_by = v_uid::TEXT
     WHERE id = p_order_id RETURNING * INTO v_new;

    -- A casa marcada no mapa era do endereço antigo
    v_moved := (v_new.order_type, v_new.address_street, v_new.address_number, v_new.address_neighborhood)
               IS DISTINCT FROM (v_old.order_type, v_old.address_street, v_old.address_number, v_old.address_neighborhood);
    IF v_moved THEN
        DELETE FROM delivery_courier WHERE order_id = p_order_id;
        IF v_type = 'DELIVERY' THEN
            INSERT INTO delivery_courier (order_id, dest_lat, dest_lng, dest_hidden)
            SELECT p_order_id, p.lat, p.lng, v_new.address_saved FROM customer_places p
             WHERE p.phone = place_phone(v_phone) AND p.place_key = place_key(v_street, v_number)
            ON CONFLICT (order_id) DO NOTHING;
        END IF;
    END IF;

    -- Papel: o que ainda não saiu da impressora é trocado pelo certo, sem marca; o que já saiu ganha a via corrigida
    IF auto_print_enabled() THEN
        v_kitchen_waiting := false;
        FOR r IN DELETE FROM print_queue WHERE order_id = p_order_id AND origin = 'DELIVERY' AND status = 'PENDING' AND kind IN ('ORDER', 'DELIVERY_SUMMARY') RETURNING kind LOOP
            v_kitchen_waiting := v_kitchen_waiting OR r.kind = 'ORDER';
        END LOOP;
        -- 'DISPENSADO' = cupom de bebida que não chegou a virar papel
        IF v_removed <> '[]' AND EXISTS (SELECT 1 FROM print_queue WHERE order_id = p_order_id AND origin = 'DELIVERY' AND kind = 'ORDER' AND printer IS DISTINCT FROM 'DISPENSADO') THEN
            PERFORM enqueue_print('CANCEL', p_order_id, v_new.order_number, 'KITCHEN', 'DELIVERY', NULL, v_new.customer_name, v_removed,
                                  jsonb_build_object('reason', 'SÓ ISTO SAIU. O resto do pedido continua', 'order_type', v_new.order_type),
                                  'DLV-EDIT-CANCEL-' || p_order_id || '-' || v_new.version);
        END IF;
        IF EXISTS (SELECT 1 FROM print_queue WHERE order_id = p_order_id AND origin = 'DELIVERY' AND kind = 'ORDER' AND printer IS DISTINCT FROM 'DISPENSADO') THEN
            IF v_kitchen_waiting OR v_items_changed OR v_new.order_type <> v_old.order_type OR v_new.customer_name <> v_old.customer_name THEN
                PERFORM enqueue_delivery_copy(p_order_id, 'KITCHEN', true, 'PEDIDO ALTERADO: vale este papel', v_marks);
            END IF;
        ELSE
            PERFORM enqueue_delivery_copy(p_order_id, 'KITCHEN', false, NULL);
        END IF;
        PERFORM enqueue_delivery_copy(p_order_id, 'CUSTOMER',
            EXISTS (SELECT 1 FROM print_queue WHERE order_id = p_order_id AND origin = 'DELIVERY' AND kind = 'DELIVERY_SUMMARY'), 'PEDIDO ALTERADO: vale este papel');
    END IF;

    SELECT jsonb_agg(to_jsonb(i) ORDER BY i.product_name) INTO v_after FROM delivery_order_items i WHERE i.delivery_order_id = p_order_id;
    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, old_data, new_data)
    VALUES (v_new.shift_id, v_uid, 'EDITAR_DELIVERY', 'delivery_orders', p_order_id::TEXT,
            jsonb_build_object('order', to_jsonb(v_old) - 'pix_qr_code', 'items', v_before),
            jsonb_build_object('order_number', v_new.order_number, 'total', v_new.total, 'old_total', v_old.total,
                               'order', to_jsonb(v_new) - 'pix_qr_code', 'items', v_after));

    RETURN jsonb_build_object('id', v_new.id, 'order_number', v_new.order_number, 'total', v_new.total, 'version', v_new.version,
                              'awaiting_payment', false, 'duplicate', false);
END;
$function$;
REVOKE ALL ON FUNCTION pontox.edit_delivery_order(uuid, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.edit_delivery_order(uuid, integer, jsonb) TO authenticated;

-- 2ª via da mesa igual ao cupom normal: tudo o que está na mesa, quem lançou e o total (a antiga esquecia bebida e valor)
CREATE OR REPLACE FUNCTION pontox.reprint_table_production(p_table_id uuid, p_sector pontox.production_sector DEFAULT NULL::pontox.production_sector, p_reason text DEFAULT 'Reimpressão solicitada na mesa'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA', 'CHURRASQUEIRA', 'COZINHA', 'BAR']::app_role[]);
    v_tab tabs%ROWTYPE;
    v_number INT;
    v_local BOOLEAN;
    v_waiter TEXT;
    v_items JSONB;
BEGIN
    SELECT * INTO v_tab FROM tabs WHERE table_id = p_table_id AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Mesa sem comanda aberta.'; END IF;
    SELECT number INTO v_number FROM restaurant_tables WHERE id = p_table_id;
    v_local := COALESCE(v_number, 900) >= 900;
    v_items := tab_ticket_items(v_tab.id, (SELECT jsonb_agg(id::TEXT) FROM orders WHERE tab_id = v_tab.id));
    IF v_items IS NULL OR v_items = '[]'::jsonb THEN RAISE EXCEPTION 'Esta mesa não tem itens para reimprimir.'; END IF;
    SELECT string_agg(DISTINCT p.name, ' e ') INTO v_waiter FROM orders o JOIN profiles p ON p.id = o.created_by WHERE o.tab_id = v_tab.id;
    v_waiter := COALESCE(v_waiter, (SELECT name FROM profiles WHERE id = v_uid));

    PERFORM enqueue_print('ORDER', v_tab.id, COALESCE(v_number, 0), 'KITCHEN', 'SALAO', v_number,
                          CASE WHEN v_local THEN with_tab_total(COALESCE(v_tab.customer_name, 'Cliente'), v_tab.id) ELSE v_tab.customer_name END,
                          v_items,
                          jsonb_build_object('waiter', CASE WHEN v_local THEN v_waiter ELSE with_tab_total(v_waiter, v_tab.id) END,
                                             'order_notes', '2ª VIA DE PRODUÇÃO - ' || p_reason),
                          'REP-TABLE-' || v_tab.id || '-' || gen_random_uuid(), true, p_reason);
    RETURN jsonb_build_object('success', true, 'enqueued_count', 1);
END;
$function$;
