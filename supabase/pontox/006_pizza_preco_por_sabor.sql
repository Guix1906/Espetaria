-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): PREÇO DA PIZZA POR SABOR
--  Em pizza_sizes[].prices a chave pode ser o id do PRODUTO (sabor) ou o da CATEGORIA (grupo).
--  O do sabor vale mais. Mesma regra de flavorPrice em src/lib/pizza.ts.
--  Precisa da 005. Publicar o site ANTES de gravar preços por sabor. Idempotente.
-- ============================================================================
DO $do$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.pizza_item(uuid,jsonb)'::regprocedure);
    v_old TEXT := $a$(v_size->'prices'->>(v_p.category_id::TEXT))::NUMERIC$a$;
    v_new TEXT := $a$COALESCE(v_size->'prices'->>(v_id::TEXT), v_size->'prices'->>(v_p.category_id::TEXT))::NUMERIC$a$;
BEGIN
    IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
    IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'pizza_item mudou: ajuste a 006 antes de rodar.'; END IF;
    EXECUTE replace(v_def, v_old, v_new);
END
$do$;
