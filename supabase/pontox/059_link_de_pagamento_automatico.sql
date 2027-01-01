-- 059 (01/01, SÓ no Sanduba, pedido do dono): pedido lançado no painel com "PIX pelo link" ou "Cartão pelo link" já manda
-- o link sozinho para o WhatsApp do cliente. Entra na mesma fila dos outros avisos (evento PAYMENT_LINK), que tenta de
-- novo se falhar. Pedido que o próprio cliente faz no cardápio não recebe: ele já está com a tela de pagamento aberta.
-- Publicar antes a função sanduba-whatsapp, que tem o texto. Pode rodar de novo.
DO $mig$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.trg_queue_delivery_whatsapp()'::regprocedure);
    v_old TEXT := 'IF NEW.status = ''AWAITING_PAYMENT'' THEN RETURN NULL; END IF;' || chr(10) || '        v_event := ''CONFIRMED'';';
    v_check TEXT;
BEGIN
    IF position('PAYMENT_LINK' IN v_def) > 0 THEN RETURN; END IF;
    IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'A função mudou: trecho não encontrado.'; END IF;

    SELECT conname INTO STRICT v_check FROM pg_constraint
     WHERE conrelid = 'pontox.whatsapp_outbox'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%(event = ANY%';
    EXECUTE format('ALTER TABLE pontox.whatsapp_outbox DROP CONSTRAINT %I', v_check);
    EXECUTE format('ALTER TABLE pontox.whatsapp_outbox ADD CONSTRAINT %I CHECK (event IN (''PAYMENT_LINK'', ''CONFIRMED'', ''PAID'', ''PREPARING'', ''READY'', ''OUT_FOR_DELIVERY'', ''DELIVERED'', ''CANCELLED''))', v_check);

    EXECUTE replace(v_def, v_old,
        'IF NEW.status = ''AWAITING_PAYMENT'' AND NEW.source IS DISTINCT FROM ''PAINEL'' THEN RETURN NULL; END IF;' || chr(10) ||
        '        v_event := CASE WHEN NEW.status = ''AWAITING_PAYMENT'' THEN ''PAYMENT_LINK'' ELSE ''CONFIRMED'' END;');
END $mig$;
