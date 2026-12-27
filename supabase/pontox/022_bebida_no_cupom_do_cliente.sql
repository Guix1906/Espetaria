-- Sanduba do Del (só schema pontox), 27/12, pedido do dono: bebida pedida pelo próprio cliente sai no cupom da cozinha.
-- Na mesa atendida por garçom a bebida não imprime (ele mesmo pega). No QR da mesa e no consumo no local (cardápio ou
-- painel) não há garçom no pedido: a bebida não saía em papel nenhum e ninguém era avisado.
-- Esses pedidos passam por create_table_qr_order e têm a chave começando em "qr:"; o do garçom, não.
BEGIN;
DO $mig$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.trg_enqueue_order_prints()'::regprocedure);
    v_anchor TEXT := '           -- Sucos saem na cozinha para preparo imediato';
BEGIN
    IF v_def NOT LIKE '%Pedido feito sem garçom%' THEN
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'trg_enqueue_order_prints mudou'; END IF;
        EXECUTE replace(v_def, v_anchor,
            '           -- Pedido feito sem garçom (QR da mesa, consumo no local): a bebida também sai no papel' || chr(10) ||
            '           (NEW.idempotency_key LIKE ''qr:%'' AND (oi.sector = ''BAR'' OR p.type = ''BEBIDA''))' || chr(10) ||
            '           OR' || chr(10) || v_anchor);
    END IF;
END $mig$;
COMMIT;
SELECT 'BEBIDA_NO_CUPOM_OK' AS resultado;
