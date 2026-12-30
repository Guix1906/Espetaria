-- 050 (30/12, pedido do dono, SÓ no Sanduba): o que a operadora digita no Lançar pedido fica guardado e aparece no próximo.
--  * place_staff_order: cliente novo (entrega, retirada ou consumo no local) entra em `customers`. Quem já está no
--    cadastro não é alterado; o endereço fica no próprio pedido, que nunca é apagado.
--  * find_customers: busca por parte do nome ou do telefone, com os endereços já usados. Só Master, Gerente e Caixa;
--    o cardápio, que é público, continua recebendo o endereço resumido (get_saved_address).
-- Aplicada em 30/12. Pode rodar de novo.

CREATE OR REPLACE FUNCTION pontox.find_customers(p_term text)
 RETURNS TABLE(phone text, name text, street text, number text, neighborhood text, complement text, reference text, last_at timestamptz)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
#variable_conflict use_column
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA']::app_role[]);
    v_digits TEXT := regexp_replace(COALESCE(p_term, ''), '\D', '', 'g');
    v_from CONSTANT TEXT := 'áàâãäéèêëíìîïóòôõöúùûüç';
    v_to CONSTANT TEXT := 'aaaaaeeeeiiiiooooouuuuc';
    v_words TEXT[];
BEGIN
    -- "55" na frente não faz parte do número
    IF length(v_digits) > 11 THEN v_digits := regexp_replace(v_digits, '^55', ''); END IF;
    -- Cada palavra digitada precisa aparecer no nome, em qualquer ordem
    SELECT array_agg('%' || w || '%') INTO v_words
      FROM regexp_split_to_table(regexp_replace(translate(lower(TRIM(COALESCE(p_term, ''))), v_from, v_to), '[^a-z0-9 ]', '', 'g'), '\s+') w WHERE w <> '';
    IF p_term ~ '[[:alpha:]]' THEN v_digits := ''; END IF;
    IF length(v_digits) < 4 AND (v_digits <> '' OR v_words IS NULL OR length(array_to_string(v_words, '')) - 2 * cardinality(v_words) < 3 OR p_term !~ '[[:alpha:]]') THEN RETURN; END IF;

    RETURN QUERY
    WITH seen AS (
        SELECT regexp_replace(regexp_replace(o.phone, '\D', '', 'g'), '^55(?=\d{10,11}$)', '') AS phone, NULLIF(TRIM(o.customer_name), '') AS name,
               CASE WHEN o.order_type = 'DELIVERY' THEN NULLIF(TRIM(o.address_street), '') END AS street, o.address_number AS number, o.address_neighborhood AS neighborhood,
               o.address_complement AS complement, o.address_reference AS reference, o.created_at AS at
          FROM delivery_orders o
        UNION ALL
        SELECT substring(t.notes FROM 'WhatsApp (\d{10,13})'), NULLIF(TRIM(t.customer_name), ''), NULL, NULL, NULL, NULL, NULL, t.opened_at
          FROM tabs t WHERE t.notes LIKE '%WhatsApp %'
        UNION ALL
        SELECT a.phone, NULLIF(TRIM(a.name), ''), NULLIF(TRIM(a.street), ''), a.number, a.neighborhood, a.complement, a.reference, COALESCE(a.last_order_on, DATE '2000-01-01')::TIMESTAMPTZ
          FROM customer_addresses a
        UNION ALL
        SELECT c.phone, NULLIF(TRIM(c.name), ''), NULL, NULL, NULL, NULL, NULL, COALESCE(c.legacy_last_order_on, DATE '2000-01-01')::TIMESTAMPTZ
          FROM customers c WHERE c.phone IS NOT NULL
    ),
    -- Quem bate com a busca, os mais recentes primeiro
    hits AS (
        SELECT s.phone, MAX(s.at) AS at FROM seen s
         WHERE length(s.phone) BETWEEN 10 AND 11
           AND (CASE WHEN v_digits <> '' THEN s.phone LIKE '%' || v_digits || '%'
                     ELSE regexp_replace(translate(lower(s.name), v_from, v_to), '[^a-z0-9 ]', '', 'g') LIKE ALL (v_words) END)
         GROUP BY s.phone ORDER BY MAX(s.at) DESC, s.phone LIMIT 8
    ),
    -- Um por endereço: a mesma casa escrita igual aparece uma vez só, com os dados do pedido mais novo
    places AS (
        SELECT DISTINCT ON (s.phone, translate(lower(s.street), v_from, v_to), lower(TRIM(s.number))) s.*
          FROM seen s JOIN hits h ON h.phone = s.phone WHERE s.street IS NOT NULL
         ORDER BY s.phone, translate(lower(s.street), v_from, v_to), lower(TRIM(s.number)), s.at DESC
    ),
    ranked AS (SELECT p.*, row_number() OVER (PARTITION BY p.phone ORDER BY p.at DESC) AS place FROM places p)
    SELECT h.phone, (SELECT s.name FROM seen s WHERE s.phone = h.phone AND s.name IS NOT NULL ORDER BY s.at DESC LIMIT 1),
           r.street, r.number, r.neighborhood, r.complement, r.reference, h.at
      FROM hits h LEFT JOIN ranked r ON r.phone = h.phone AND r.place <= 3
     ORDER BY h.at DESC, h.phone, r.place LIMIT 12;
END;
$function$;
REVOKE ALL ON FUNCTION pontox.find_customers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.find_customers(text) TO authenticated;

-- Cliente novo entra no cadastro junto com o pedido; se o cadastro falhar, o pedido sai do mesmo jeito
DO $do$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.place_staff_order(jsonb)'::regprocedure);
    v_mark TEXT := '    PERFORM set_config(''pontox.staff_order'', '''', true);';
BEGIN
    IF position('INSERT INTO customers' IN v_def) > 0 THEN RETURN; END IF; -- já aplicada
    IF array_length(string_to_array(v_def, v_mark), 1) <> 2 THEN RAISE EXCEPTION '050: place_staff_order diferente do esperado'; END IF;
    v_def := replace(v_def, v_mark, $new$    BEGIN
        INSERT INTO customers (phone, name, whatsapp)
        SELECT d.phone, LEFT(TRIM(p_order->>'customer_name'), 80), d.phone
          FROM (SELECT regexp_replace(regexp_replace(COALESCE(p_order->>'phone', ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '') AS phone) d
         WHERE length(d.phone) BETWEEN 10 AND 11 AND length(TRIM(COALESCE(p_order->>'customer_name', ''))) >= 2
        ON CONFLICT (phone) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

$new$ || v_mark);
    EXECUTE v_def;
END;
$do$;
