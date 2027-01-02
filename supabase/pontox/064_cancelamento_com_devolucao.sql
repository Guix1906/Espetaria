-- 064 (01/01, SÓ no Sanduba, pedido do dono): pedido pago pelo Mercado Pago e cancelado em até 1 hora do pagamento tem o
-- dinheiro devolvido sozinho.
--  * O CLIENTE cancela pela página do pedido, só enquanto está em preparo: pronto ou na rua não (receberia o lanche e o dinheiro).
--  * A EQUIPE cancelando dentro da mesma 1 hora também devolve. Depois disso continua o aviso "Devolver pagamento".
--  * Quem fala com o Mercado Pago é a função pagamento-online; aqui fica a fila (`online_refunds`), uma linha por pedido.
--  * Confirmada a devolução, o cliente recebe um WhatsApp (evento REFUNDED).
--  * Cancelamentos de antes desta migração não entram na fila.
-- Aplicar ANTES de publicar as funções (pagamento-online e sanduba-whatsapp) e o site. Pode rodar de novo.

CREATE TABLE IF NOT EXISTS pontox.online_refunds (
    order_id UUID PRIMARY KEY REFERENCES pontox.delivery_orders(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    amount NUMERIC(10, 2) NOT NULL,
    requested_by TEXT NOT NULL CHECK (requested_by IN ('CLIENTE', 'EQUIPE')),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'FAILED')),
    refund_id TEXT, -- pedido de devolução já aceito pelo Mercado Pago
    attempts INT NOT NULL DEFAULT 0,
    next_try_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    done_at TIMESTAMPTZ
);
ALTER TABLE pontox.online_refunds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pontox.online_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON pontox.online_refunds TO authenticated;
GRANT ALL ON pontox.online_refunds TO service_role;
DROP POLICY IF EXISTS "Staff read online refunds" ON pontox.online_refunds;
CREATE POLICY "Staff read online refunds" ON pontox.online_refunds FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) = ANY (ARRAY['MASTER', 'GERENTE', 'CAIXA']::pontox.app_role[]));

-- Acorda a função. Sem chave de propósito: ela só devolve o que já está nesta fila, e só o banco põe na fila.
CREATE OR REPLACE FUNCTION pontox.wake_online_refunds() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $fn$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM online_refunds WHERE status = 'PENDING' AND next_try_at <= NOW()) THEN RETURN; END IF;
    PERFORM net.http_post(url := 'https://byamgmjeqawznkagouwd.supabase.co/functions/v1/pagamento-online?action=refund',
                          body := '{}'::jsonb, headers := '{"Content-Type": "application/json"}'::jsonb);
EXCEPTION WHEN OTHERS THEN NULL; -- a tarefa de cada minuto tenta de novo
END $fn$;
REVOKE ALL ON FUNCTION pontox.wake_online_refunds() FROM PUBLIC, anon, authenticated;

-- Cancelou um pedido pago online há menos de 1 hora: entra na fila. Venda já entregue e excluída no Financeiro não é devolução.
CREATE OR REPLACE FUNCTION pontox.trg_request_online_refund() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $fn$
BEGIN
    INSERT INTO online_refunds (order_id, provider_id, amount, requested_by)
    VALUES (NEW.id, NEW.pix_provider_id, NEW.total, CASE WHEN NEW.updated_by = 'CLIENTE' THEN 'CLIENTE' ELSE 'EQUIPE' END)
    ON CONFLICT (order_id) DO NOTHING;
    PERFORM wake_online_refunds();
    RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION pontox.trg_request_online_refund() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS request_online_refund ON pontox.delivery_orders;
CREATE TRIGGER request_online_refund AFTER UPDATE OF status ON pontox.delivery_orders FOR EACH ROW
    WHEN (NEW.status = 'CANCELLED' AND OLD.status NOT IN ('CANCELLED', 'DELIVERED', 'AWAITING_PAYMENT')
          AND NEW.paid_at IS NOT NULL AND NEW.pix_provider_id IS NOT NULL AND NEW.paid_at > NOW() - INTERVAL '1 hour')
    EXECUTE FUNCTION pontox.trg_request_online_refund();

-- Página do pedido: até quando pode cancelar e como está a devolução. Quem tem o link do pedido já vê o resto.
CREATE OR REPLACE FUNCTION pontox.get_order_cancellation(p_order_id UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $fn$
    SELECT jsonb_build_object(
        'until', CASE WHEN o.status IN ('PENDING', 'CONFIRMED', 'PREPARING') AND o.pix_provider_id IS NOT NULL
                       AND o.paid_at > NOW() - INTERVAL '1 hour' THEN o.paid_at + INTERVAL '1 hour' END,
        'refund', r.status, 'amount', COALESCE(r.amount, o.total))
      FROM delivery_orders o LEFT JOIN online_refunds r ON r.order_id = o.id WHERE o.id = p_order_id;
$fn$;
REVOKE ALL ON FUNCTION pontox.get_order_cancellation(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pontox.get_order_cancellation(UUID) TO anon, authenticated, service_role;

-- Cancelamento feito pelo cliente. Só a função pagamento-online chama. Nenhum produto do Sanduba controla estoque (047).
CREATE OR REPLACE FUNCTION pontox.customer_cancel_paid_order(p_order_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $fn$
DECLARE
    c_reason CONSTANT TEXT := 'Cancelado pelo cliente';
    v_order delivery_orders;
BEGIN
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'message', 'Pedido não encontrado.'); END IF;
    IF v_order.status = 'CANCELLED' THEN RETURN jsonb_build_object('ok', true); END IF; -- toque repetido
    IF v_order.status NOT IN ('PENDING', 'CONFIRMED', 'PREPARING') THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Seu pedido já ficou pronto e não pode mais ser cancelado por aqui. Fale com a loja.');
    END IF;
    IF v_order.paid_at IS NULL OR v_order.pix_provider_id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'message', 'Este pedido não foi pago pelo site. Para cancelar, fale com a loja.');
    END IF;
    IF v_order.paid_at <= NOW() - INTERVAL '1 hour' THEN
        RETURN jsonb_build_object('ok', false, 'message', 'O prazo de 1 hora para cancelar já passou. Fale com a loja.');
    END IF;

    UPDATE delivery_orders SET status = 'CANCELLED', cancel_reason = c_reason, updated_by = 'CLIENTE' WHERE id = p_order_id;
    PERFORM enqueue_print('CANCEL', p_order_id, v_order.order_number, 'KITCHEN', 'DELIVERY', NULL, v_order.customer_name,
        (SELECT jsonb_agg(jsonb_build_object('name', product_name, 'quantity', quantity, 'doneness', doneness, 'notes', notes))
           FROM delivery_order_items WHERE delivery_order_id = p_order_id),
        jsonb_build_object('reason', c_reason, 'order_type', v_order.order_type), 'DLV-CANCEL-' || p_order_id || '-KITCHEN');
    INSERT INTO audit_logs (shift_id, action, entity_type, entity_id, new_data)
    VALUES (v_order.shift_id, 'CANCELAR_DELIVERY', 'delivery_orders', p_order_id::TEXT,
            jsonb_build_object('reason', c_reason, 'by', 'CLIENTE', 'order_number', v_order.order_number, 'total', v_order.total));
    RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION pontox.customer_cancel_paid_order(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.customer_cancel_paid_order(UUID) TO service_role;

-- Pega o que está na hora de devolver. O próximo horário já fica marcado: duas chamadas juntas não pegam o mesmo pedido.
CREATE OR REPLACE FUNCTION pontox.claim_online_refunds(p_order_id UUID DEFAULT NULL) RETURNS SETOF pontox.online_refunds
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $fn$
    UPDATE online_refunds SET attempts = attempts + 1, next_try_at = NOW() + make_interval(mins => LEAST(attempts + 1, 10))
     WHERE order_id IN (SELECT order_id FROM online_refunds
                         WHERE status = 'PENDING' AND next_try_at <= NOW() AND (p_order_id IS NULL OR order_id = p_order_id)
                         ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED)
    RETURNING *;
$fn$;
REVOKE ALL ON FUNCTION pontox.claim_online_refunds(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.claim_online_refunds(UUID) TO service_role;

-- Aviso novo na fila do WhatsApp: "foi devolvido"
ALTER TABLE pontox.whatsapp_outbox DROP CONSTRAINT IF EXISTS whatsapp_outbox_event_check;
ALTER TABLE pontox.whatsapp_outbox ADD CONSTRAINT whatsapp_outbox_event_check
    CHECK (event IN ('PAYMENT_LINK', 'CONFIRMED', 'PAID', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED', 'REFUNDED'));

-- Devolução confirmada (por aqui, pelo aviso do Mercado Pago ou feita à mão no site deles): sai da fila.
DO $mig$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.register_online_refund(uuid,text,text)'::regprocedure);
    v_old TEXT := 'IF NOT FOUND THEN RETURN; END IF;';
BEGIN
    IF position('online_refunds' IN v_def) > 0 THEN RETURN; END IF;
    IF array_length(string_to_array(v_def, v_old), 1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION '064: register_online_refund diferente do esperado'; END IF;
    EXECUTE replace(v_def, v_old, v_old || '
    UPDATE online_refunds SET status = ''DONE'', done_at = NOW(), last_error = NULL WHERE order_id = p_order_id AND provider_id = p_provider_id AND status <> ''DONE'';
    IF p_kind = ''refunded'' AND v_order.status = ''CANCELLED'' AND v_order.pix_provider_id = p_provider_id AND COALESCE(v_order.phone, '''') <> '''' THEN
        INSERT INTO whatsapp_outbox (delivery_order_id, event, phone) VALUES (p_order_id, ''REFUNDED'', v_order.phone) ON CONFLICT (delivery_order_id, event) DO NOTHING;
        PERFORM wake_whatsapp_dispatch();
    END IF;');
END $mig$;

SELECT cron.schedule('pontox-devolver-pagamento', '* * * * *', 'SELECT pontox.wake_online_refunds()');
