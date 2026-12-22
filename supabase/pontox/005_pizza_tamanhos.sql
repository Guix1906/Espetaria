-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): PIZZA POR TAMANHO COM VÁRIOS SABORES
--  * restaurant_settings.pizza_sizes guarda os tamanhos, quantos sabores cada um aceita e o
--    preço por grupo de pizza (editável em Configurações → Loja → Pizzas).
--    prices = null → usa o preço do próprio produto (é o caso da Fatia 25 cm).
--    grupo sem preço → aquele grupo não é vendido naquele tamanho.
--  * O item do pedido pode trazer "pizza": {"size": "...", "flavors": ["id", ...]}.
--    Quem calcula nome e preço é o banco (vale o sabor mais caro); o preço do aparelho é ignorado.
--  * Item sem "pizza" continua exatamente como antes.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente: pode rodar mais de uma vez.
-- ============================================================================
BEGIN;

ALTER TABLE pontox.restaurant_settings ADD COLUMN IF NOT EXISTS pizza_sizes JSONB;

-- 1. Tamanhos iniciais (preços do dono, 22/12: valem para Premium e Doces) ---------------------
UPDATE pontox.restaurant_settings
   SET pizza_sizes = (
        WITH g AS (
            SELECT jsonb_agg(id::TEXT) AS ids FROM pontox.categories WHERE name IN ('Pizzas Premium', 'Pizzas Doces')
        ), s(ord, id, label, max_flavors, active, price) AS (VALUES
            (1, 'fatia',   'Fatia 25 cm', 1, true,  NULL::NUMERIC),
            (2, 'pequena', 'Pequena',     2, true,  55),
            (3, 'media',   'Média',       2, true,  65),
            (4, 'grande',  'Grande',      3, false, 80),
            (5, 'familia', 'Família',     3, true,  90),
            (6, 'trem',    'Trem',        3, false, 200)
        )
        SELECT jsonb_agg(jsonb_build_object(
                 'id', s.id, 'label', s.label, 'max_flavors', s.max_flavors, 'active', s.active,
                 'prices', CASE WHEN s.price IS NOT NULL THEN
                     (SELECT jsonb_object_agg(c, s.price) FROM g, jsonb_array_elements_text(g.ids) c) END
               ) ORDER BY s.ord)
          FROM s)
 WHERE pizza_sizes IS NULL;

-- 2. O cardápio público precisa enxergar os tamanhos -------------------------------------------
CREATE OR REPLACE VIEW pontox.restaurant_settings_public AS
SELECT id, name, address, phone, cnpj, service_fee_percent, allow_custom_service_fee, timezone,
       pix_key, pix_key_type, pix_merchant_name, pix_merchant_city, auto_print_orders, print_paper_width,
       whatsapp_auto_enabled, whatsapp_dispatch_url, print_templates, delivery_cutoff_time, created_at, updated_at,
       delivery_eta, pickup_eta, daily_rice_flavors, daily_juice_flavors, delivery_open_override_date,
       saved_rice_flavors, pix_auto_enabled, pizza_sizes
  FROM pontox.restaurant_settings;

-- 3. Nome e preço da pizza montada (mesma regra de src/lib/pizza.ts) ---------------------------
CREATE OR REPLACE FUNCTION pontox.pizza_item(p_product_id UUID, p_pizza JSONB)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox' AS $$
DECLARE
    v_size JSONB;
    v_ids UUID[];
    v_id UUID;
    v_p RECORD;
    v_one NUMERIC(10, 2);
    v_price NUMERIC(10, 2) := 0;
    v_names TEXT[] := '{}';
BEGIN
    SELECT s INTO v_size
      FROM restaurant_settings r, jsonb_array_elements(COALESCE(r.pizza_sizes, '[]'::JSONB)) s
     WHERE s->>'id' = p_pizza->>'size' AND (s->>'active')::BOOLEAN
     LIMIT 1;
    IF v_size IS NULL THEN
        RAISE EXCEPTION 'Este tamanho de pizza não está disponível. Atualize a página e escolha de novo.';
    END IF;

    IF jsonb_typeof(p_pizza->'flavors') IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Escolha o sabor da pizza.';
    END IF;
    SELECT array_agg(f::UUID ORDER BY ord) INTO v_ids
      FROM jsonb_array_elements_text(p_pizza->'flavors') WITH ORDINALITY AS t(f, ord);
    IF v_ids IS NULL OR NOT (p_product_id = ANY (v_ids)) THEN
        RAISE EXCEPTION 'Escolha o sabor da pizza.';
    END IF;
    IF cardinality(v_ids) > (v_size->>'max_flavors')::INT THEN
        RAISE EXCEPTION 'A pizza % aceita até % sabor(es).', v_size->>'label', v_size->>'max_flavors';
    END IF;
    IF (SELECT count(DISTINCT x) FROM unnest(v_ids) x) <> cardinality(v_ids) THEN
        RAISE EXCEPTION 'Sabor de pizza repetido.';
    END IF;

    FOREACH v_id IN ARRAY v_ids LOOP
        SELECT p.name, p.price, p.active, p.available, p.category_id, c.name AS category INTO v_p
          FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = v_id;
        IF NOT FOUND OR NOT v_p.active OR v_p.category !~* '^pizza' THEN
            RAISE EXCEPTION 'Um sabor de pizza saiu do cardápio.';
        END IF;
        IF NOT v_p.available THEN
            RAISE EXCEPTION 'Sabor "%" indisponível no momento.', v_p.name;
        END IF;
        v_one := CASE WHEN jsonb_typeof(v_size->'prices') = 'object'
                      THEN (v_size->'prices'->>(v_p.category_id::TEXT))::NUMERIC ELSE v_p.price END;
        IF v_one IS NULL OR v_one <= 0 THEN
            RAISE EXCEPTION 'Sabor "%" não é vendido no tamanho %.', v_p.name, v_size->>'label';
        END IF;
        v_price := GREATEST(v_price, v_one);
        v_names := v_names || regexp_replace(v_p.name, '^pizzas?\s+(de\s+)?', '', 'i');
    END LOOP;

    RETURN jsonb_build_object('price', v_price,
                              'name', 'Pizza ' || (v_size->>'label') || ': ' || array_to_string(v_names, ' + '));
END;
$$;
REVOKE ALL ON FUNCTION pontox.pizza_item(UUID, JSONB) FROM PUBLIC, anon, authenticated;

-- 4. As três funções que criam pedido passam a usar pizza_item. Texto diferente do esperado: para tudo.
DO $do$
DECLARE
    r RECORD;
    v_def TEXT;
    v_block TEXT := $b$        IF jsonb_typeof(v_item->'pizza') = 'object' THEN
            v_product.price := (pizza_item(v_product.id, v_item->'pizza')->>'price')::NUMERIC;
            v_product.name := pizza_item(v_product.id, v_item->'pizza')->>'name';
        END IF;

$b$;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('create_order_atomic',   '        INSERT INTO order_items ('),
        ('create_table_qr_order', '        INSERT INTO order_items ('),
        ('place_delivery_order',  '        INSERT INTO delivery_order_items (')
    ) AS t(fn, anchor) LOOP
        SELECT pg_get_functiondef(p.oid) INTO STRICT v_def
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'pontox' AND p.proname = r.fn;
        CONTINUE WHEN position('pizza_item(' IN v_def) > 0;
        IF (length(v_def) - length(replace(v_def, r.anchor, ''))) <> length(r.anchor) THEN
            RAISE EXCEPTION 'Função % mudou: ajuste a 005 antes de rodar.', r.fn;
        END IF;
        EXECUTE replace(v_def, r.anchor, v_block || r.anchor);
    END LOOP;
END
$do$;

COMMIT;
