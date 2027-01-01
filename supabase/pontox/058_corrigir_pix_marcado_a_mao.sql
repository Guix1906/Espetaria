-- 058 (01/01, SÓ no Sanduba, pedido do dono): "PIX já recebido" marcado pela equipe por engano não tinha conserto.
-- Em 30/12 um pedido foi lançado como PIX pago, o cliente ia pagar em dinheiro com troco, e a edição soltou outro cupom
-- "JÁ PAGO". Agora, enquanto está em produção, a edição pode trocar esse PIX por dinheiro ou maquininha: o pedido deixa
-- de estar pago e o cupom novo sai com o valor para cobrar e o troco. Pagamento confirmado pelo Mercado Pago
-- (pix_provider_id) continua sem mudar. O antes e o depois ficam em audit_logs (EDITAR_DELIVERY), como sempre.
-- Muda só estes trechos da função que está no banco. Pode rodar de novo.
DO $mig$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.edit_delivery_order(uuid, integer, jsonb)'::regprocedure);
    v_pair TEXT[];
BEGIN
    IF position('v_unpay' IN v_def) > 0 THEN RETURN; END IF;
    FOREACH v_pair SLICE 1 IN ARRAY ARRAY[
        ARRAY['    v_moved BOOLEAN;',
              '    v_moved BOOLEAN;' || chr(10) || '    v_unpay BOOLEAN;'],
        ARRAY['    IF v_old.paid_at IS NOT NULL THEN',
              '    -- PIX marcado à mão pela equipe, corrigido para pagar na entrega (058)' || chr(10) ||
              '    v_unpay := v_old.paid_at IS NOT NULL AND v_old.payment_method = ''PIX'' AND v_old.paid_by IS NOT NULL' || chr(10) ||
              '               AND v_old.pix_provider_id IS NULL AND COALESCE(v_payment, '''') IN (''DINHEIRO'', ''CARTAO_ENTREGA'');' || chr(10) ||
              '    IF v_old.paid_at IS NOT NULL AND NOT v_unpay THEN'],
        ARRAY['paid_at = CASE WHEN v_received THEN NOW() ELSE paid_at END, paid_by = CASE WHEN v_received THEN v_uid ELSE paid_by END,',
              'paid_at = CASE WHEN v_unpay THEN NULL WHEN v_received THEN NOW() ELSE paid_at END, paid_by = CASE WHEN v_unpay THEN NULL WHEN v_received THEN v_uid ELSE paid_by END,']
    ] LOOP
        IF (length(v_def) - length(replace(v_def, v_pair[1], ''))) / length(v_pair[1]) <> 1 THEN
            RAISE EXCEPTION 'A função mudou: trecho não encontrado uma única vez (%).', left(v_pair[1], 60);
        END IF;
        v_def := replace(v_def, v_pair[1], v_pair[2]);
    END LOOP;
    EXECUTE v_def;
END $mig$;
