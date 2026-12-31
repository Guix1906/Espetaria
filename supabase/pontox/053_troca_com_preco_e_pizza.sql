-- 053 (30/12, pedido do dono, SÓ no Sanduba): troca de item.
-- 1) Trocar por pizza lançava o preço da fatia: agora recebe tamanho e sabores (p_pizza) e usa a mesma conta dos
--    outros pedidos (pizza_item). Sem p_pizza (tela antiga aberta), recusa e pede para atualizar.
-- 2) O papel da troca sai como o de qualquer pedido da mesa: na cozinha, com o preço do item e o total da mesa.
-- Pode rodar de novo.
DROP FUNCTION IF EXISTS pontox.swap_order_item_atomic(uuid, uuid, integer, pontox.meat_doneness, text, uuid, boolean, text);

CREATE OR REPLACE FUNCTION pontox.swap_order_item_atomic(
    p_order_item_id uuid, p_new_product_id uuid, p_new_quantity integer,
    p_new_doneness pontox.meat_doneness DEFAULT NULL, p_new_notes text DEFAULT NULL, p_new_item_id uuid DEFAULT NULL,
    p_return_stock boolean DEFAULT true, p_reason text DEFAULT 'Troca de item solicitado', p_pizza jsonb DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA']::app_role[]);
    v_old_item order_items%ROWTYPE;
    v_old_product products%ROWTYPE;
    v_old_stock daily_prep_stock%ROWTYPE;
    v_new_product products%ROWTYPE;
    v_new_stock daily_prep_stock%ROWTYPE;
    v_order orders%ROWTYPE;
    v_tab tabs%ROWTYPE;
    v_table_number INT;
    v_local BOOLEAN;
    v_waiter TEXT;
    v_pizza JSONB;
    v_new_item_id UUID;
    v_new_balance INT;
    v_new_sector production_sector;
BEGIN
    -- 1. Valida item antigo
    SELECT * INTO v_old_item FROM order_items WHERE id = p_order_item_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item do pedido não encontrado.'; END IF;
    IF v_old_item.status = 'CANCELLED' THEN RAISE EXCEPTION 'Item já cancelado.'; END IF;
    IF v_old_item.status = 'DELIVERED' THEN RAISE EXCEPTION 'Item já entregue à mesa não pode ser trocado.'; END IF;

    -- 2. Valida comanda e pedido
    SELECT * INTO v_order FROM orders WHERE id = v_old_item.order_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;

    SELECT * INTO v_tab FROM tabs WHERE id = v_order.tab_id AND status = 'OPEN';
    IF NOT FOUND THEN RAISE EXCEPTION 'Comanda encerrada ou inválida.'; END IF;

    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = v_order.table_id;
    SELECT name INTO v_waiter FROM profiles WHERE id = v_uid;

    -- 3. Valida novo produto
    SELECT * INTO v_new_product FROM products WHERE id = p_new_product_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Novo produto não encontrado.'; END IF;
    IF NOT v_new_product.active THEN RAISE EXCEPTION 'Produto % está indisponível.', v_new_product.name; END IF;

    IF p_new_quantity <= 0 THEN RAISE EXCEPTION 'Quantidade deve ser maior que zero.'; END IF;

    -- Pizza: nome e preço vêm do tamanho e dos sabores, como em qualquer pedido
    IF jsonb_typeof(p_pizza) = 'object' THEN
        v_pizza := pizza_item(v_new_product.id, p_pizza);
        v_new_product.price := (v_pizza->>'price')::NUMERIC;
        v_new_product.name := v_pizza->>'name';
    ELSIF EXISTS (SELECT 1 FROM categories WHERE id = v_new_product.category_id AND name ~* '^pizza')
          AND EXISTS (SELECT 1 FROM restaurant_settings WHERE jsonb_array_length(COALESCE(pizza_sizes, '[]'::JSONB)) > 0) THEN
        RAISE EXCEPTION 'Escolha o tamanho e os sabores da pizza. Se a tela não perguntar, atualize a página.';
    END IF;

    -- 4. Devolve estoque do item antigo se solicitado e aplicável
    SELECT * INTO v_old_product FROM products WHERE id = v_old_item.product_id;
    IF v_old_product.tracks_stock AND COALESCE(p_return_stock, true) THEN
        SELECT * INTO v_old_stock FROM daily_prep_stock
         WHERE shift_id = v_old_item.shift_id AND product_id = v_old_item.product_id FOR UPDATE;
        IF FOUND THEN
            UPDATE daily_prep_stock
               SET current_quantity = current_quantity + v_old_item.quantity,
                   consumed_quantity = GREATEST(0, consumed_quantity - v_old_item.quantity),
                   is_exhausted = false,
                   updated_by = v_uid::TEXT
             WHERE id = v_old_stock.id;

            UPDATE products SET available = true WHERE id = v_old_product.id;

            INSERT INTO stock_movements (shift_id, product_id, quantity, movement_type,
                                         previous_balance, new_balance, order_item_id, reason, user_id)
            VALUES (v_old_item.shift_id, v_old_product.id, v_old_item.quantity, 'CANCELAMENTO_RETORNO',
                    v_old_stock.current_quantity, v_old_stock.current_quantity + v_old_item.quantity,
                    v_old_item.id, 'Troca de item: retorno ao estoque (' || p_reason || ')', v_uid);
        END IF;
    END IF;

    -- 5. Cancela o item antigo (o motivo vai no cupom de cancelamento)
    INSERT INTO order_item_status_history (order_item_id, from_status, to_status, changed_by, notes)
    VALUES (p_order_item_id, v_old_item.status, 'CANCELLED', v_uid, 'Troca por ' || v_new_product.name);

    UPDATE order_items
       SET status = 'CANCELLED', updated_by = v_uid::TEXT, updated_at = NOW()
     WHERE id = p_order_item_id;

    -- 6. O cupom de cancelamento sai pelo gatilho trg_enqueue_item_cancel_print (não imprime duas vezes)

    -- 7. Dá baixa no estoque do novo produto se aplicável
    IF v_new_product.tracks_stock THEN
        SELECT * INTO v_new_stock FROM daily_prep_stock
         WHERE shift_id = v_old_item.shift_id AND product_id = v_new_product.id FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Produto "%" não lançado na produção do turno.', v_new_product.name;
        END IF;
        IF v_new_stock.is_exhausted THEN
            RAISE EXCEPTION 'Produto "%" está esgotado.', v_new_product.name;
        END IF;
        IF v_new_stock.current_quantity < p_new_quantity THEN
            RAISE EXCEPTION 'Estoque insuficiente para "%" (disponível: %, solicitado: %).',
                v_new_product.name, v_new_stock.current_quantity, p_new_quantity;
        END IF;

        v_new_balance := v_new_stock.current_quantity - p_new_quantity;
        UPDATE daily_prep_stock
           SET current_quantity = v_new_balance,
               consumed_quantity = consumed_quantity + p_new_quantity,
               is_exhausted = (v_new_balance = 0) OR is_exhausted,
               exhausted_at = CASE WHEN v_new_balance = 0 THEN NOW() ELSE exhausted_at END,
               updated_by = v_uid::TEXT
         WHERE id = v_new_stock.id;

        IF v_new_balance = 0 THEN
            UPDATE products SET available = false WHERE id = v_new_product.id;
        END IF;

        INSERT INTO stock_movements (shift_id, product_id, quantity, movement_type,
                                     previous_balance, new_balance, order_id, reason, user_id)
        VALUES (v_old_item.shift_id, v_new_product.id, -p_new_quantity, 'VENDA',
                v_new_stock.current_quantity, v_new_balance, v_order.id, 'Troca de item', v_uid);
    END IF;

    -- 8. Insere novo order_item
    v_new_item_id := COALESCE(p_new_item_id, gen_random_uuid());
    v_new_sector := CASE WHEN v_new_product.name ~* 'suco|refresco|jarra' THEN 'KITCHEN'::production_sector ELSE v_new_product.sector END;

    INSERT INTO order_items (
        id, order_id, shift_id, product_id, product_name, unit_price, quantity,
        doneness, notes, sector, status, updated_by
    ) VALUES (
        v_new_item_id, v_order.id, v_old_item.shift_id, v_new_product.id, v_new_product.name,
        v_new_product.price, p_new_quantity, p_new_doneness, p_new_notes, v_new_sector,
        CASE WHEN v_new_sector = 'GRILL' THEN 'IN_PREPARATION'::order_item_status
             WHEN (v_new_sector = 'BAR' OR v_new_product.type = 'BEBIDA') AND NOT (v_new_product.name ~* 'suco|refresco|jarra') THEN 'DELIVERED'::order_item_status
             ELSE 'RECEIVED'::order_item_status END,
        v_uid::TEXT
    );

    -- 9. Papel da troca: só o item novo, com o preço e o total da mesa (a loja só tem a impressora da cozinha)
    IF auto_print_enabled() THEN
        v_local := COALESCE(v_table_number, 900) >= 900;
        PERFORM enqueue_print(
            'ORDER', v_order.id, v_order.order_number, 'KITCHEN', 'SALAO', v_table_number,
            CASE WHEN v_local THEN with_tab_total(COALESCE(v_tab.customer_name, 'Cliente'), v_tab.id) ELSE v_tab.customer_name END,
            jsonb_build_array(jsonb_build_object('name', v_new_product.name, 'quantity', p_new_quantity, 'unit_price', v_new_product.price,
                                                 'doneness', p_new_doneness, 'item_id', v_new_item_id, 'notes', p_new_notes)),
            jsonb_build_object('waiter', CASE WHEN v_local THEN v_waiter ELSE with_tab_total(v_waiter, v_tab.id) END,
                               'order_notes', 'TROCA DE ITEM'),
            'ORD-' || v_order.id || '-SWAP-' || v_new_item_id || '-KITCHEN'
        );
    END IF;

    -- 10. Recalcula totais da comanda e status do pedido
    PERFORM recompute_order_status(v_order.id);
    PERFORM recalc_tab_totals(v_tab.id);

    RETURN jsonb_build_object(
        'success', true,
        'old_item_id', p_order_item_id,
        'new_item_id', v_new_item_id,
        'order_number', v_order.order_number
    );
END;
$function$;

REVOKE ALL ON FUNCTION pontox.swap_order_item_atomic(uuid, uuid, integer, pontox.meat_doneness, text, uuid, boolean, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.swap_order_item_atomic(uuid, uuid, integer, pontox.meat_doneness, text, uuid, boolean, text, jsonb) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
