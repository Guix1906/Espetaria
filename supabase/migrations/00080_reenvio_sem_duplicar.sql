-- 00080 - Sabor da Carne, 26/12: internet caindo e vários garçons sem pedido nem mesa em dobro (mesma regra da pontox/019).
-- 1) create_order_atomic: confere a chave do pedido DE NOVO depois de travar a comanda. Antes, se a repetição chegasse
--    enquanto o primeiro envio ainda gravava, ela era recusada e o celular podia devolver os itens ao carrinho.
-- 2) open_tab_atomic: repetir a abertura da MESMA comanda (resposta perdida na internet) devolve a comanda já aberta,
--    em vez de dizer que a mesa já está ocupada.
BEGIN;
DO $mig$
DECLARE v_def TEXT; v_anchor TEXT;
BEGIN
    v_def := pg_get_functiondef('public.create_order_atomic(uuid,uuid,uuid,jsonb,text,text)'::regprocedure);
    v_anchor := '    IF v_table_id IS NULL THEN';
    IF v_def NOT LIKE '%repetição que chegou junto%' THEN
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'create_order_atomic mudou'; END IF;
        EXECUTE replace(v_def, v_anchor,
            '    -- repetição que chegou junto com o primeiro envio: com a comanda travada, ele já terminou de gravar' || chr(10) ||
            '    IF p_idempotency_key IS NOT NULL THEN' || chr(10) ||
            '        SELECT * INTO v_order FROM orders WHERE idempotency_key = p_idempotency_key;' || chr(10) ||
            '        IF FOUND THEN' || chr(10) ||
            '            RETURN jsonb_build_object(''order_id'', v_order.id, ''order_number'', v_order.order_number, ''duplicate'', true);' || chr(10) ||
            '        END IF;' || chr(10) || '    END IF;' || chr(10) || chr(10) || v_anchor);
    END IF;

    v_def := pg_get_functiondef('public.open_tab_atomic(uuid,uuid,uuid,text,integer,text)'::regprocedure);
    v_anchor := '    IF EXISTS (SELECT 1 FROM tabs WHERE table_id = p_table_id AND status = ''OPEN'') THEN';
    IF v_def NOT LIKE '%mesma abertura repetida%' THEN
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'open_tab_atomic mudou'; END IF;
        EXECUTE replace(v_def, v_anchor,
            '    -- mesma abertura repetida pelo celular' || chr(10) ||
            '    SELECT * INTO v_tab FROM tabs WHERE id = p_tab_id AND table_id = p_table_id;' || chr(10) ||
            '    IF FOUND THEN RETURN to_jsonb(v_tab); END IF;' || chr(10) || chr(10) || v_anchor);
    END IF;
END $mig$;
COMMIT;
SELECT 'GARCONS_SEM_DUPLICAR_OK' AS resultado;
