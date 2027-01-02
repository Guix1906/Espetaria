-- 063 (01/01, SÓ no Sanduba, pedido do dono): a equipe pode lançar e editar pedido sem o WhatsApp do cliente.
--  * Entrega, retirada e consumo no local pelo painel aceitam o número vazio. No cardápio do cliente continua obrigatório.
--  * Número pela metade continua recusado.
--  * Sem número: nenhum aviso entra na fila do WhatsApp, não usa cashback, e cada consumo no local abre a própria comanda.
-- Troca só os trechos abaixo nas funções que já estão no banco. Se algum estiver diferente do esperado, para sem mudar nada.
-- Pode rodar de novo.
DO $mig$
DECLARE
    c RECORD;
    v_def TEXT;
BEGIN
    FOR c IN SELECT * FROM (VALUES
        ('pontox.place_delivery_order(jsonb)',
         $a$IF length(v_phone) < 10 OR length(v_phone) > 13 THEN RAISE EXCEPTION 'Informe um telefone com DDD válido.'; END IF;$a$,
         $b$IF (length(v_phone) < 10 OR length(v_phone) > 13) AND NOT (v_phone = '' AND is_staff_order()) THEN RAISE EXCEPTION 'Informe um telefone com DDD válido.'; END IF;$b$),
        ('pontox.place_delivery_order(jsonb)',
         $a$IF COALESCE((p_order->>'cashback')::NUMERIC, 0) > 0 THEN$a$,
         $b$IF COALESCE((p_order->>'cashback')::NUMERIC, 0) > 0 AND v_phone = '' THEN RAISE EXCEPTION 'Para usar o cashback, informe o WhatsApp do cliente.'; END IF;
    IF COALESCE((p_order->>'cashback')::NUMERIC, 0) > 0 THEN$b$),
        ('pontox.edit_delivery_order(uuid,integer,jsonb)',
         $a$IF length(v_phone) < 10 OR length(v_phone) > 13 THEN RAISE EXCEPTION 'Informe um telefone com DDD válido.'; END IF;$a$,
         $b$IF v_phone <> '' AND (length(v_phone) < 10 OR length(v_phone) > 13) THEN RAISE EXCEPTION 'Informe um telefone com DDD válido.'; END IF;$b$),
        ('pontox.create_local_order(jsonb,text,text,text,boolean)',
         $a$IF length(v_phone) NOT BETWEEN 10 AND 13 THEN$a$,
         $b$IF length(v_phone) NOT BETWEEN 10 AND 13 AND NOT (v_phone = '' AND is_staff_order()) THEN$b$),
        -- Sem isto, o número vazio casaria com a comanda de qualquer cliente
        ('pontox.create_local_order(jsonb,text,text,text,boolean)',
         $a$AND t.notes LIKE '%WhatsApp ' || v_phone || '%'$a$,
         $b$AND v_phone <> '' AND t.notes LIKE '%WhatsApp ' || v_phone || '%'$b$),
        ('pontox.create_local_order(jsonb,text,text,text,boolean)',
         $a$SET notes = 'CONSUMO LOCAL · WhatsApp ' || v_phone$a$,
         $b$SET notes = CASE WHEN v_phone = '' THEN 'CONSUMO LOCAL' ELSE 'CONSUMO LOCAL · WhatsApp ' || v_phone END$b$),
        ('pontox.trg_queue_delivery_whatsapp()',
         $a$IF TG_OP = 'INSERT' THEN$a$,
         $b$IF COALESCE(NEW.phone, '') = '' THEN RETURN NULL; END IF; -- lançado sem WhatsApp: não há a quem avisar
    IF TG_OP = 'INSERT' THEN$b$)
    ) AS t(fn, old_text, new_text) LOOP
        v_def := pg_get_functiondef(c.fn::regprocedure);
        CONTINUE WHEN position(c.new_text IN v_def) > 0;
        IF array_length(string_to_array(v_def, c.old_text), 1) IS DISTINCT FROM 2 THEN
            RAISE EXCEPTION '063: % diferente do esperado (%)', c.fn, left(c.old_text, 60);
        END IF;
        EXECUTE replace(v_def, c.old_text, c.new_text);
    END LOOP;
END $mig$;
