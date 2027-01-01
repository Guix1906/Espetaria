-- 060 (01/01, SÓ no Sanduba, pedido do dono): ao tocar em "Mandar para entrega", o cliente da entrega também recebe no
-- WhatsApp que o pedido está pronto e já vai sair. Antes só a retirada recebia o aviso de pronto (evento READY).
-- "Saiu para entrega" continua sendo outra mensagem, no outro botão. Não manda nada para quem já estava pronto.
-- Publicar antes a função sanduba-whatsapp, que tem o texto da entrega. Pode rodar de novo.
DO $mig$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.trg_queue_delivery_whatsapp()'::regprocedure);
    v_old TEXT := 'NEW.status IS DISTINCT FROM OLD.status AND NEW.order_type = ''PICKUP'' AND NEW.status = ''READY'' THEN';
    v_new TEXT := 'NEW.status IS DISTINCT FROM OLD.status AND NEW.status = ''READY'' THEN';
BEGIN
    IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
    IF position(v_old IN v_def) = 0 THEN RAISE EXCEPTION 'A função mudou: trecho não encontrado.'; END IF;
    EXECUTE replace(v_def, v_old, v_new);
END $mig$;
