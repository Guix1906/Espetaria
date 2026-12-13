-- ============================================================================
-- PONTO X — ATUALIZAÇÃO PARA OPERAÇÃO DE RESTAURANTE GRANDE
-- Rodar no SQL Editor do Supabase (schema pontox). Totalmente idempotente.
-- ============================================================================
SET search_path = pontox;

-- 1. MESAS: até 899 mesas + campo Ambiente/Praça (900+ reservado p/ consumo local)
ALTER TABLE pontox.restaurant_tables ADD COLUMN IF NOT EXISTS area TEXT;

DROP FUNCTION IF EXISTS pontox.create_restaurant_table(INT, INT);
CREATE OR REPLACE FUNCTION pontox.create_restaurant_table(
    p_number INT,
    p_capacity INT DEFAULT 4,
    p_area TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pontox
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    v_id UUID;
    v_area TEXT := NULLIF(TRIM(COALESCE(p_area, '')), '');
BEGIN
    IF p_number < 1 OR p_number > 899 THEN
        RAISE EXCEPTION 'Número da mesa deve estar entre 1 e 899.';
    END IF;
    IF p_capacity < 1 OR p_capacity > 50 THEN
        RAISE EXCEPTION 'Capacidade deve estar entre 1 e 50.';
    END IF;
    IF EXISTS (SELECT 1 FROM restaurant_tables WHERE number = p_number AND active) THEN
        RAISE EXCEPTION 'Já existe uma mesa ativa com o número %.', p_number;
    END IF;

    INSERT INTO restaurant_tables (number, capacity, area, status, active, updated_by)
    VALUES (p_number, p_capacity, v_area, 'LIVRE', true, v_uid)
    RETURNING id INTO v_id;

    INSERT INTO audit_logs (user_id, action, entity_type, entity_id, new_data)
    VALUES (v_uid, 'CRIAR_MESA', 'restaurant_tables', v_id::TEXT,
            jsonb_build_object('number', p_number, 'capacity', p_capacity, 'area', v_area));

    RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION pontox.create_restaurant_table(INT, INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.create_restaurant_table(INT, INT, TEXT) TO authenticated;

DROP FUNCTION IF EXISTS pontox.update_restaurant_table(UUID, INT, INT);
CREATE OR REPLACE FUNCTION pontox.update_restaurant_table(
    p_table_id UUID,
    p_number INT,
    p_capacity INT,
    p_area TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pontox
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    v_old RECORD;
    v_area TEXT := NULLIF(TRIM(COALESCE(p_area, '')), '');
BEGIN
    SELECT * INTO v_old FROM restaurant_tables WHERE id = p_table_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Mesa não encontrada.'; END IF;

    IF p_number < 1 OR p_number > 899 THEN
        RAISE EXCEPTION 'Número da mesa deve estar entre 1 e 899.';
    END IF;
    IF p_capacity < 1 OR p_capacity > 50 THEN
        RAISE EXCEPTION 'Capacidade deve estar entre 1 e 50.';
    END IF;
    IF EXISTS (SELECT 1 FROM restaurant_tables WHERE number = p_number AND id <> p_table_id AND active) THEN
        RAISE EXCEPTION 'Já existe outra mesa ativa com o número %.', p_number;
    END IF;
    IF v_old.status = 'OCUPADA' AND p_number <> v_old.number THEN
        RAISE EXCEPTION 'Não é possível alterar o número de uma mesa ocupada.';
    END IF;

    UPDATE restaurant_tables
       SET number = p_number,
           capacity = p_capacity,
           area = v_area,
           updated_by = v_uid,
           updated_at = NOW()
     WHERE id = p_table_id;

    INSERT INTO audit_logs (user_id, action, entity_type, entity_id, old_data, new_data)
    VALUES (v_uid, 'EDITAR_MESA', 'restaurant_tables', p_table_id::TEXT,
            jsonb_build_object('number', v_old.number, 'capacity', v_old.capacity, 'area', v_old.area),
            jsonb_build_object('number', p_number, 'capacity', p_capacity, 'area', v_area));
END;
$$;
REVOKE ALL ON FUNCTION pontox.update_restaurant_table(UUID, INT, INT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.update_restaurant_table(UUID, INT, INT, TEXT) TO authenticated;

-- 2. CARDÁPIO DIGITAL COMPLETO (todas as categorias ativas, não só Carnes)
CREATE OR REPLACE FUNCTION pontox.get_public_menu()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pontox
AS $$
DECLARE
    v_shift_id UUID;
    v_is_open BOOLEAN;
BEGIN
    SELECT id INTO v_shift_id FROM shifts WHERE status = 'ABERTO' ORDER BY opened_at DESC LIMIT 1;
    v_is_open := (v_shift_id IS NOT NULL AND COALESCE(delivery_hours_open(NOW()), FALSE));

    RETURN jsonb_build_object(
        'is_open', v_is_open,
        'shift_id', v_shift_id,
        'restaurant', (SELECT jsonb_build_object('name', name, 'phone', phone, 'address', address,
                                                 'pix_key', pix_key, 'pix_key_type', pix_key_type,
                                                 'pix_merchant_name', pix_merchant_name, 'pix_merchant_city', pix_merchant_city)
                         FROM restaurant_settings LIMIT 1),
        'zones', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', name, 'fee', fee) ORDER BY display_order, name)
                             FROM delivery_zones WHERE active), '[]'::jsonb),
        'categories', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.display_order)
                                  FROM categories c WHERE c.active), '[]'::jsonb),
        'products', COALESCE((
            SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object(
                       'stock_available', CASE WHEN p.tracks_stock THEN COALESCE(s.current_quantity, 0) END,
                       'is_exhausted', CASE WHEN p.tracks_stock THEN (s.id IS NULL OR s.is_exhausted OR s.current_quantity <= 0) ELSE NOT p.available END
                   ) ORDER BY p.display_order, p.name)
              FROM products p
              LEFT JOIN daily_prep_stock s ON s.product_id = p.id AND s.shift_id = v_shift_id
             WHERE p.active), '[]'::jsonb)
    );
END;
$$;
GRANT EXECUTE ON FUNCTION pontox.get_public_menu() TO anon, authenticated;

-- 3. ATIVAR PONTO DA CARNE NOS PRATOS DE CARNES
UPDATE pontox.products
   SET allows_doneness = true,
       updated_at = NOW()
 WHERE active = true
   AND category_id IN (SELECT id FROM pontox.categories WHERE name ILIKE 'Carnes')
   AND allows_doneness = false;

-- 4. ORGANIZAR BEBIDAS QUE ESTAVAM MISTURADAS NA CATEGORIA "Bebidas"
DO $$
DECLARE
    v_bebidas UUID;
    v_vinhos UUID;
    v_doses UUID;
    v_coqueteis UUID;
BEGIN
    SELECT id INTO v_bebidas FROM pontox.categories WHERE name ILIKE 'Bebidas' LIMIT 1;
    SELECT id INTO v_vinhos FROM pontox.categories WHERE name ILIKE 'Carta de vinhos' LIMIT 1;
    SELECT id INTO v_doses FROM pontox.categories WHERE name ILIKE 'Doses' LIMIT 1;
    SELECT id INTO v_coqueteis FROM pontox.categories WHERE name ILIKE 'Coquetéis com álcool' LIMIT 1;

    IF v_bebidas IS NOT NULL AND v_vinhos IS NOT NULL THEN
        UPDATE pontox.products
           SET category_id = v_vinhos, updated_at = NOW()
         WHERE category_id = v_bebidas
           AND (name ILIKE 'Vinho %' OR name ILIKE 'Dom Raul%' OR name ILIKE 'Espumante %'
                OR name ILIKE 'Almar %' OR name ILIKE 'Chandon%');
    END IF;

    IF v_bebidas IS NOT NULL AND v_doses IS NOT NULL THEN
        UPDATE pontox.products
           SET category_id = v_doses, updated_at = NOW()
         WHERE category_id = v_bebidas
           AND (name ILIKE 'Dose %' OR name ILIKE '% dose%' OR name ILIKE '%(dose)%');
    END IF;

    IF v_bebidas IS NOT NULL AND v_coqueteis IS NOT NULL THEN
        UPDATE pontox.products
           SET category_id = v_coqueteis, updated_at = NOW()
         WHERE category_id = v_bebidas
           AND (name ILIKE 'Negroni%' OR name ILIKE 'Beijo de Afrodite%' OR name ILIKE '%clericot%');
    END IF;
END $$;

-- 5. KDS DO BAR NO PONTO X: drinks, chopp, sucos, vinhos e doses entram na fila do Bar
--    enquanto água, refrigerante e gelo continuam indo direto como entregues.
CREATE OR REPLACE FUNCTION pontox.trg_salon_drinks_delivered()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pontox
AS $$
BEGIN
    IF NEW.status = 'RECEIVED'
       AND (NEW.sector = 'BAR' OR EXISTS (SELECT 1 FROM products WHERE id = NEW.product_id AND type = 'BEBIDA'))
       AND NEW.product_name ~* '(água|agua|refrigerante|coca|guaraná|guarana|h2o|energético|energetico|red bull|baly|gelo|limão|limao)'
       AND NEW.product_name !~* '(jarra|suco|chopp|dose|vinho|clericot|negroni|gin|gim|whisky|coquetel)' THEN
        NEW.status := 'DELIVERED';
        NEW.delivered_at := COALESCE(NEW.delivered_at, NOW());
    END IF;
    RETURN NEW;
END;
$$;

-- 6. TRANSFERÊNCIA PARCIAL DE ITENS ENTRE MESAS (livre ou ocupada)
CREATE OR REPLACE FUNCTION pontox.transfer_items_atomic(
    p_source_tab_id UUID,
    p_target_table_id UUID,
    p_items JSONB -- [{ order_item_id, quantity }]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pontox
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA']::app_role[]);
    v_source_tab tabs;
    v_target_tab tabs;
    v_source_table restaurant_tables;
    v_target_table restaurant_tables;
    v_dest_order_id UUID;
    v_entry JSONB;
    v_item order_items;
    v_move_qty INT;
    v_moved_total INT := 0;
BEGIN
    IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Selecione pelo menos um item para transferir.';
    END IF;

    SELECT * INTO v_source_tab FROM tabs WHERE id = p_source_tab_id FOR UPDATE;
    IF NOT FOUND OR v_source_tab.status <> 'OPEN' THEN
        RAISE EXCEPTION 'Comanda de origem não encontrada ou já encerrada.';
    END IF;
    IF v_source_tab.table_id = p_target_table_id THEN
        RAISE EXCEPTION 'Escolha uma mesa diferente da atual.';
    END IF;

    SELECT * INTO v_source_table FROM restaurant_tables WHERE id = v_source_tab.table_id FOR UPDATE;
    SELECT * INTO v_target_table FROM restaurant_tables WHERE id = p_target_table_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Mesa de destino não encontrada.'; END IF;

    -- Busca comanda aberta na mesa de destino ou cria uma nova
    SELECT * INTO v_target_tab FROM tabs WHERE table_id = p_target_table_id AND status = 'OPEN' FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO tabs (shift_id, table_id, customer_name, people_count, status, opened_by, service_fee_enabled, updated_by)
        VALUES (v_source_tab.shift_id, p_target_table_id, 'Mesa ' || v_target_table.number, 1, 'OPEN', v_uid, v_source_tab.service_fee_enabled, v_uid::TEXT)
        RETURNING * INTO v_target_tab;

        UPDATE restaurant_tables
           SET status = 'OCUPADA', updated_by = v_uid::TEXT, updated_at = NOW()
         WHERE id = p_target_table_id;
    END IF;

    -- Cria um pedido container na comanda de destino para abrigar os itens movidos
    INSERT INTO orders (shift_id, tab_id, table_id, status, notes, created_by, updated_by)
    VALUES (v_source_tab.shift_id, v_target_tab.id, p_target_table_id, 'CONFIRMED',
            'Itens transferidos da Mesa ' || COALESCE(v_source_table.number::TEXT, '?'), v_uid, v_uid::TEXT)
    RETURNING id INTO v_dest_order_id;

    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_move_qty := (v_entry->>'quantity')::INT;
        IF v_move_qty IS NULL OR v_move_qty <= 0 THEN CONTINUE; END IF;

        SELECT oi.* INTO v_item
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
         WHERE oi.id = (v_entry->>'order_item_id')::UUID
           AND o.tab_id = p_source_tab_id
           AND oi.status <> 'CANCELLED'
         FOR UPDATE OF oi;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Um dos itens selecionados não pertence mais a esta comanda.';
        END IF;
        IF v_move_qty > v_item.quantity THEN
            RAISE EXCEPTION 'Quantidade maior que o disponível para "%".', v_item.product_name;
        END IF;

        IF v_move_qty = v_item.quantity THEN
            UPDATE order_items
               SET order_id = v_dest_order_id, updated_by = v_uid::TEXT, updated_at = NOW()
             WHERE id = v_item.id;
            PERFORM recompute_order_status(v_item.order_id);
        ELSE
            UPDATE order_items
               SET quantity = v_item.quantity - v_move_qty, updated_by = v_uid::TEXT, updated_at = NOW()
             WHERE id = v_item.id;

            INSERT INTO order_items (
                order_id, shift_id, product_id, product_name, unit_price, quantity,
                doneness, notes, sector, status, prepared_at, delivered_at, updated_by
            ) VALUES (
                v_dest_order_id, v_item.shift_id, v_item.product_id, v_item.product_name, v_item.unit_price, v_move_qty,
                v_item.doneness, v_item.notes, v_item.sector, v_item.status, v_item.prepared_at, v_item.delivered_at, v_uid::TEXT
            );
        END IF;

        v_moved_total := v_moved_total + v_move_qty;
    END LOOP;

    IF v_moved_total = 0 THEN
        RAISE EXCEPTION 'Nenhum item válido foi transferido.';
    END IF;

    PERFORM recompute_order_status(v_dest_order_id);
    PERFORM recalc_tab_totals(v_source_tab.id);
    PERFORM recalc_tab_totals(v_target_tab.id);

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (
        v_source_tab.shift_id,
        v_uid,
        'TRANSFERIR_ITENS',
        'tabs',
        p_source_tab_id::TEXT,
        jsonb_build_object(
            'target_tab_id', v_target_tab.id,
            'source_table_number', v_source_table.number,
            'target_table_number', v_target_table.number,
            'moved_units', v_moved_total
        )
    );

    RETURN jsonb_build_object(
        'success', true,
        'source_tab_id', v_source_tab.id,
        'target_tab_id', v_target_tab.id,
        'moved_units', v_moved_total
    );
END;
$$;
REVOKE ALL ON FUNCTION pontox.transfer_items_atomic(UUID, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.transfer_items_atomic(UUID, UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
