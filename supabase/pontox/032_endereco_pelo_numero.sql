-- 032 (28/12, pedido do dono, SÓ no Sanduba): digitou o WhatsApp, o endereço vem junto.
--  * customer_addresses: último endereço de entrega de cada cliente, trazido do sistema antigo (Anota AI, 12 meses).
--    Os dados entram por fora (nunca no GitHub, que é público). Pedido novo feito aqui vale mais que o importado.
--  * Operador (logado): vê o endereço completo e corrige.
--  * Cardápio (sem login): qualquer pessoa pode digitar o número de outra, então o banco só devolve o endereço
--    resumido ("Rua E••• I•••, Centro"). Quem aceita manda saved_address = true e o banco preenche o completo no
--    pedido, que vai para a loja e o cupom. A página de acompanhamento desse pedido também mostra resumido.

CREATE TABLE IF NOT EXISTS pontox.customer_addresses (
    phone TEXT PRIMARY KEY,
    name TEXT,
    street TEXT NOT NULL,
    number TEXT NOT NULL,
    neighborhood TEXT,
    complement TEXT,
    reference TEXT,
    last_order_on DATE,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE pontox.customer_addresses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pontox.customer_addresses FROM anon, authenticated;
GRANT SELECT ON pontox.customer_addresses TO authenticated;
GRANT ALL ON pontox.customer_addresses TO service_role;
DROP POLICY IF EXISTS "Managers read customer addresses" ON pontox.customer_addresses;
CREATE POLICY "Managers read customer addresses" ON pontox.customer_addresses FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) = ANY (ARRAY['MASTER', 'GERENTE', 'CAIXA']::pontox.app_role[]));

ALTER TABLE pontox.delivery_orders ADD COLUMN IF NOT EXISTS address_saved BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS delivery_orders_phone_idx ON pontox.delivery_orders (phone, created_at DESC);

/* Endereço completo de um número: o último pedido daqui ou, sem ele, o importado. Só em bairro atendido. */
CREATE OR REPLACE FUNCTION pontox.saved_address_of(p_phone text)
 RETURNS TABLE (street text, number text, neighborhood text, complement text, reference text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
    WITH d AS (SELECT regexp_replace(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '^55(?=\d{11}$)', '') AS phone),
    found AS (
        (SELECT o.address_street, o.address_number, o.address_neighborhood, o.address_complement, o.address_reference, 1 AS pri
           FROM delivery_orders o, d
          WHERE length(d.phone) = 11 AND o.phone IN (d.phone, '55' || d.phone) AND o.order_type = 'DELIVERY'
            AND o.status NOT IN ('CANCELLED', 'AWAITING_PAYMENT') AND length(o.address_street) >= 3
          ORDER BY o.created_at DESC LIMIT 1)
        UNION ALL
        SELECT a.street, a.number, a.neighborhood, a.complement, a.reference, 2 FROM customer_addresses a, d WHERE a.phone = d.phone
        ORDER BY pri LIMIT 1)
    SELECT f.address_street, f.address_number, f.address_neighborhood, f.address_complement, f.address_reference
      FROM found f JOIN delivery_zones z ON z.name = f.address_neighborhood AND z.active;
$function$;

/* "Rua Exemplo Inventado de Teste 10" vira "Rua E••• I••• de T••• ••": dá para o dono reconhecer, não para um estranho achar. */
CREATE OR REPLACE FUNCTION pontox.mask_street(p_street text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT string_agg(CASE
               WHEN n = 1 AND w ~* '^(rua|r\.?|avenida|av\.?|travessa|tv\.?|pra[cç]a|rodovia|br|beco|alameda|estrada|conjunto|vila)$' THEN w
               WHEN w ~* '^(de|da|do|das|dos|e)$' THEN w
               WHEN w ~ '\d' THEN '••'
               ELSE left(w, 1) || '•••' END, ' ' ORDER BY n)
      FROM regexp_split_to_table(trim(COALESCE(p_street, '')), '\s+') WITH ORDINALITY t(w, n) WHERE w <> '';
$function$;

CREATE OR REPLACE FUNCTION pontox.get_saved_address(p_phone text)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT jsonb_build_object('street', mask_street(s.street), 'neighborhood', s.neighborhood) FROM saved_address_of(p_phone) s;
$function$;

REVOKE ALL ON FUNCTION pontox.saved_address_of(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.mask_street(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION pontox.get_saved_address(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pontox.get_saved_address(text) TO anon, authenticated;

/* Muda só os trechos necessários das duas funções que já existem; se o texto não for o esperado, para tudo. */
DO $do$
DECLARE
    v_def TEXT;
    v_new TEXT;
BEGIN
    v_def := replace(pg_get_functiondef('pontox.place_delivery_order(jsonb)'::regprocedure), E'\r', '');
    IF v_def NOT LIKE '%saved_address%' THEN
        v_new := replace(v_def, E'    v_awaiting BOOLEAN;\n', E'    v_awaiting BOOLEAN;\n    v_saved RECORD;\n    v_use_saved BOOLEAN := COALESCE((p_order->>''saved_address'')::BOOLEAN, false);\n');
        IF v_new = v_def THEN RAISE EXCEPTION '032: declaração não encontrada'; END IF;
        v_def := v_new;
        v_new := replace(v_def, E'    -- Validações de entrada\n', E'    -- "Entregar neste endereço" (032): o cliente só viu o resumido, quem preenche é o banco\n'
            || E'    v_use_saved := v_use_saved AND v_type = ''DELIVERY'';\n'
            || E'    IF v_use_saved THEN\n'
            || E'        SELECT * INTO v_saved FROM saved_address_of(v_phone);\n'
            || E'        IF NOT FOUND THEN RAISE EXCEPTION ''Não achamos o seu endereço. Preencha o bairro, a rua e o número.''; END IF;\n'
            || E'        v_street := LEFT(v_saved.street, 120); v_number := LEFT(v_saved.number, 20); v_zone := v_saved.neighborhood;\n'
            || E'        p_order := p_order || jsonb_build_object(''address_complement'', v_saved.complement, ''address_reference'', v_saved.reference);\n'
            || E'    END IF;\n\n    -- Validações de entrada\n');
        IF v_new = v_def THEN RAISE EXCEPTION '032: validações não encontradas'; END IF;
        v_def := v_new;
        v_new := replace(v_def, 'status, notes, confirmed_at, paid_at, paid_by, idempotency_key)', 'status, notes, confirmed_at, paid_at, paid_by, idempotency_key, address_saved)');
        IF v_new = v_def THEN RAISE EXCEPTION '032: colunas não encontradas'; END IF;
        v_def := v_new;
        v_new := replace(v_def, E'THEN auth.uid() END, v_idem)\n', E'THEN auth.uid() END, v_idem, v_use_saved)\n');
        IF v_new = v_def THEN RAISE EXCEPTION '032: valores não encontrados'; END IF;
        EXECUTE v_new;
    END IF;

    v_def := replace(pg_get_functiondef('pontox.get_delivery_tracking(uuid)'::regprocedure), E'\r', '');
    IF v_def NOT LIKE '%address_saved%' THEN
        v_new := replace(v_def, E'''address_street'', o.address_street,\n        ''address_number'', o.address_number,\n',
            E'''address_street'', CASE WHEN o.address_saved THEN mask_street(o.address_street) ELSE o.address_street END,\n        ''address_number'', CASE WHEN o.address_saved THEN ''•••'' ELSE o.address_number END,\n');
        IF v_new = v_def THEN RAISE EXCEPTION '032: acompanhamento não encontrado'; END IF;
        v_def := v_new;
        v_new := replace(v_def, E'''address_complement'', o.address_complement,\n        ''address_reference'', o.address_reference,\n',
            E'''address_complement'', CASE WHEN NOT o.address_saved THEN o.address_complement END,\n        ''address_reference'', CASE WHEN NOT o.address_saved THEN o.address_reference END,\n');
        IF v_new = v_def THEN RAISE EXCEPTION '032: complemento não encontrado'; END IF;
        EXECUTE v_new;
    END IF;
END $do$;

NOTIFY pgrst, 'reload schema';
