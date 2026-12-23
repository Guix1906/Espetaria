-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): ADICIONAIS PAGOS (bacon, ovo, cheddar...)
--  * restaurant_settings.menu_extras = {"products": [ids dos itens que aceitam],
--    "items": [{"id", "name", "price", "active"}]} (editável em Configurações → Loja → Adicionais).
--  * O item do pedido pode trazer "extras": [{"id": "bacon", "qty": 1}, ...].
--    Quem calcula nome e preço é o banco; o preço do aparelho é ignorado.
--  * Item sem "extras" continua exatamente como antes. Pizza não aceita adicional.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente: pode rodar mais de uma vez.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '4s';

ALTER TABLE pontox.restaurant_settings ADD COLUMN IF NOT EXISTS menu_extras JSONB;

-- 1. Lista inicial: preços e itens lidos no Anota AI em 23/12 -----------------------------------
UPDATE pontox.restaurant_settings
   SET menu_extras = jsonb_build_object(
        'products', (SELECT COALESCE(jsonb_agg(p.id::TEXT ORDER BY p.name), '[]'::JSONB)
                       FROM pontox.products p JOIN pontox.categories c ON c.id = p.category_id
                      WHERE p.active AND (
                            (c.name = 'Hambúrgueres' AND p.name IN ('Costela', 'Mega', 'Super Cheddar', 'Texas', 'Tradicional', 'Hambúrguer + Alcatra', 'Hambúrguer + Picanha'))
                         OR (c.name = 'Hambúrgueres Especiais' AND p.name IN ('Barca do Del', 'Combo Minis', 'Costela Duplo', 'Meu Tudão', 'Quarteirola',
                                'Quatro Queijos 1 Carne', 'Quatro Queijos Duplo', 'Salada do Del', 'Sanduba Nordestino'))
                         OR (c.name = 'Hot Dogs' AND p.name IN ('Dog Caramelado', 'Dog do Del', 'Dogão 30 cm'))
                         OR (c.name = 'Batatas e Porções' AND p.name IN ('Porção de Batata Simples', 'Porção de Batata com Cheddar e Bacon')))),
        'items', (SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'active', active) ORDER BY ord)
                    FROM (VALUES
            (1,  'bacon',               'Bacon',                 8, true),
            (2,  'ovo',                 'Ovo',                   2, true),
            (3,  'cheddar',             'Cheddar',               5, true),
            (4,  'queijo-coalho',       'Queijo coalho',         5, true),
            (5,  'mussarela',           'Mussarela',             5, true),
            (6,  'calabresa',           'Calabresa',             5, true),
            (7,  'presunto',            'Presunto',              5, true),
            (8,  'salsicha',            'Salsicha',              2, true),
            (9,  'carne-120',           'Carne 120 g',          12, true),
            (10, 'carne-180',           'Carne 180 g',          14, true),
            (11, 'alcatra',             'Alcatra',              10, true),
            (12, 'picanha',             'Picanha',              15, true),
            (13, 'batata-100',          'Batata 100 g',         14, true),
            (14, 'cebola-caramelizada', 'Cebola caramelizada',   7, true),
            (15, 'cebola-empanada',     'Cebola empanada',       6, true),
            (16, 'alface',              'Alface',                1, true),
            (17, 'tomate',              'Tomate',                2, true),
            (18, 'cenoura',             'Cenoura',               2, true),
            (19, 'abacaxi',             'Abacaxi',               2, true),
            (20, 'geleia-pimenta',      'Geleia de pimenta',     5, true),
            (21, 'maionese-alho',       'Maionese de alho',      2, false),
            (22, 'ketchup-sache',       'Ketchup sachê',         1, true)
        ) AS v(ord, id, name, price, active)))
 WHERE menu_extras IS NULL;

-- 2. O cardápio público precisa enxergar a lista ------------------------------------------------
CREATE OR REPLACE VIEW pontox.restaurant_settings_public AS
SELECT id, name, address, phone, cnpj, service_fee_percent, allow_custom_service_fee, timezone,
       pix_key, pix_key_type, pix_merchant_name, pix_merchant_city, auto_print_orders, print_paper_width,
       whatsapp_auto_enabled, whatsapp_dispatch_url, print_templates, delivery_cutoff_time, created_at, updated_at,
       delivery_eta, pickup_eta, daily_rice_flavors, daily_juice_flavors, delivery_open_override_date,
       saved_rice_flavors, pix_auto_enabled, pizza_sizes, menu_extras
  FROM pontox.restaurant_settings;

-- 3. Preço e texto dos adicionais (mesma regra de src/lib/extras.ts) ---------------------------
CREATE OR REPLACE FUNCTION pontox.extras_item(p_product_id UUID, p_extras JSONB)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox' AS $$
DECLARE
    v_config JSONB;
    v_item JSONB;
    v_extra JSONB;
    v_qty NUMERIC;
    v_total NUMERIC := 0;
    v_price NUMERIC(10, 2) := 0;
    v_seen TEXT[] := '{}';
    v_names TEXT[] := '{}';
BEGIN
    SELECT menu_extras INTO v_config FROM restaurant_settings LIMIT 1;
    IF NOT EXISTS (SELECT 1 FROM products p JOIN categories c ON c.id = p.category_id
                    WHERE p.id = p_product_id AND c.name !~* '^pizza'
                      AND COALESCE(v_config->'products', '[]'::JSONB) ? p.id::TEXT) THEN
        RAISE EXCEPTION 'Este item não aceita adicionais. Atualize a página e escolha de novo.';
    END IF;

    FOR v_item IN SELECT x.item FROM jsonb_array_elements(p_extras) WITH ORDINALITY AS x(item, ord) ORDER BY x.ord LOOP
        SELECT e INTO v_extra FROM jsonb_array_elements(v_config->'items') e
         WHERE e->>'id' = v_item->>'id' AND (e->>'active')::BOOLEAN AND (e->>'price')::NUMERIC > 0 LIMIT 1;
        IF v_extra IS NULL THEN
            RAISE EXCEPTION 'Um adicional saiu do cardápio. Atualize a página e escolha de novo.';
        END IF;
        v_qty := (v_item->>'qty')::NUMERIC;
        v_total := v_total + COALESCE(v_qty, 0);
        IF v_total > 10 THEN
            RAISE EXCEPTION 'São até 10 adicionais por item.';
        END IF;
        IF v_qty IS NULL OR v_qty < 1 OR v_qty <> trunc(v_qty) OR (v_extra->>'id') = ANY (v_seen) THEN
            RAISE EXCEPTION 'Quantidade de "%" inválida.', v_extra->>'name';
        END IF;
        v_seen := v_seen || (v_extra->>'id');
        v_price := v_price + (v_extra->>'price')::NUMERIC * v_qty;
        v_names := v_names || (CASE WHEN v_qty > 1 THEN trunc(v_qty)::TEXT || 'x ' ELSE '' END || (v_extra->>'name'));
    END LOOP;

    RETURN jsonb_build_object('price', v_price, 'label', ' (+ ' || array_to_string(v_names, ', ') || ')');
END;
$$;
REVOKE ALL ON FUNCTION pontox.extras_item(UUID, JSONB) FROM PUBLIC, anon, authenticated;

-- 4. As três funções que criam pedido passam a usar extras_item. Texto diferente do esperado: para tudo.
DO $do$
DECLARE
    r RECORD;
    v_def TEXT;
    v_block TEXT := $b$        IF jsonb_typeof(v_item->'extras') = 'array' AND v_item->'extras' <> '[]'::JSONB THEN
            v_product.price := v_product.price + (extras_item(v_product.id, v_item->'extras')->>'price')::NUMERIC;
            v_product.name := v_product.name || (extras_item(v_product.id, v_item->'extras')->>'label');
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
        CONTINUE WHEN position('extras_item(' IN v_def) > 0;
        IF (length(v_def) - length(replace(v_def, r.anchor, ''))) <> length(r.anchor) THEN
            RAISE EXCEPTION 'Função % mudou: ajuste a 011 antes de rodar.', r.fn;
        END IF;
        EXECUTE replace(v_def, r.anchor, v_block || r.anchor);
    END LOOP;
END
$do$;

COMMIT;
