-- 00077 (12/12/2026, pedido do dono): garçom que recebeu o pagamento da mesa ("Em fechamento").
-- Desde a 00076 só o caixa encerra a mesa, mas na prática o garçom ainda recebe o dinheiro/cartão/PIX do cliente.
-- Agora ele marca "Recebi o pagamento" no celular: a mesa NÃO é encerrada, fica "Em fechamento — <nome>"
-- até o caixa encerrar. Tudo fica gravado na comanda (colunas abaixo) e em audit_logs.
-- O garçom de cada pedido já era gravado em orders.created_by (create_order_atomic); nada muda nos pedidos.
-- Idempotente: pode rodar de novo sem estragar nada.

ALTER TABLE tabs
    ADD COLUMN IF NOT EXISTS payment_received_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS payment_received_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS payment_received_method payment_method,
    ADD COLUMN IF NOT EXISTS payment_received_amount NUMERIC(10, 2),
    ADD COLUMN IF NOT EXISTS payment_received_notes TEXT;

COMMENT ON COLUMN tabs.payment_received_by IS 'Garçom que disse ter recebido o pagamento do cliente (mesa "Em fechamento"). O caixa encerra depois.';

-- ----------------------------------------------------------------------------
-- Garçom marca "Recebi o pagamento" (não encerra a mesa)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mark_tab_payment_received(
    p_tab_id UUID,
    p_method payment_method,
    p_amount NUMERIC(10, 2) DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA']::app_role[]);
    v_tab tabs;
    v_table_number INT;
    v_amount NUMERIC(10, 2);
    v_name TEXT;
BEGIN
    IF p_method IS NULL THEN
        RAISE EXCEPTION 'Informe a forma de pagamento.';
    END IF;

    SELECT * INTO v_tab FROM tabs WHERE id = p_tab_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comanda não encontrada.';
    END IF;
    IF v_tab.status <> 'OPEN' THEN
        RAISE EXCEPTION 'Esta comanda já foi encerrada pelo caixa.';
    END IF;

    v_amount := ROUND(COALESCE(p_amount, v_tab.total), 2);
    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'O valor recebido deve ser maior que zero.';
    END IF;

    UPDATE tabs
       SET payment_received_by = v_uid,
           payment_received_at = now(),
           payment_received_method = p_method,
           payment_received_amount = v_amount,
           payment_received_notes = NULLIF(TRIM(COALESCE(p_notes, '')), ''),
           updated_by = v_uid::TEXT
     WHERE id = p_tab_id
    RETURNING * INTO v_tab;

    -- A mesa vai para a fila do caixa (mesmo lugar de "Conta pedida")
    UPDATE restaurant_tables
       SET status = 'AGUARDANDO_CONTA', updated_by = v_uid::TEXT
     WHERE id = v_tab.table_id AND status <> 'AGUARDANDO_CONTA'
    RETURNING number INTO v_table_number;
    IF v_table_number IS NULL THEN
        SELECT number INTO v_table_number FROM restaurant_tables WHERE id = v_tab.table_id;
    END IF;

    SELECT name INTO v_name FROM profiles WHERE id = v_uid;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_tab.shift_id, v_uid, 'GARCOM_RECEBEU_PAGAMENTO', 'tabs', p_tab_id::TEXT,
            jsonb_build_object('table_number', v_table_number, 'method', p_method, 'amount', v_amount,
                               'total', v_tab.total, 'waiter_name', v_name, 'notes', v_tab.payment_received_notes));

    RETURN to_jsonb(v_tab);
END;
$$;

-- ----------------------------------------------------------------------------
-- Desfazer "Recebi" (engano): quem marcou, ou gerência/caixa
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION undo_tab_payment_received(p_tab_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA']::app_role[]);
    v_tab tabs;
    v_table_number INT;
BEGIN
    SELECT * INTO v_tab FROM tabs WHERE id = p_tab_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comanda não encontrada.';
    END IF;
    IF v_tab.status <> 'OPEN' THEN
        RAISE EXCEPTION 'Esta comanda já foi encerrada pelo caixa.';
    END IF;
    IF v_tab.payment_received_by IS NULL THEN
        RETURN jsonb_build_object('ok', true, 'changed', false);
    END IF;
    IF v_tab.payment_received_by <> v_uid AND current_user_role() NOT IN ('MASTER', 'GERENTE', 'CAIXA') THEN
        RAISE EXCEPTION 'Só quem marcou o recebimento, o caixa ou a gerência pode desfazer.';
    END IF;

    UPDATE tabs
       SET payment_received_by = NULL,
           payment_received_at = NULL,
           payment_received_method = NULL,
           payment_received_amount = NULL,
           payment_received_notes = NULL,
           updated_by = v_uid::TEXT
     WHERE id = p_tab_id;

    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = v_tab.table_id;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, old_data)
    VALUES (v_tab.shift_id, v_uid, 'GARCOM_RECEBIMENTO_DESFEITO', 'tabs', p_tab_id::TEXT,
            jsonb_build_object('table_number', v_table_number, 'method', v_tab.payment_received_method,
                               'amount', v_tab.payment_received_amount,
                               'waiter_name', (SELECT name FROM profiles WHERE id = v_tab.payment_received_by)));

    RETURN jsonb_build_object('ok', true, 'changed', true);
END;
$$;

REVOKE ALL ON FUNCTION mark_tab_payment_received(UUID, payment_method, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mark_tab_payment_received(UUID, payment_method, NUMERIC, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION undo_tab_payment_received(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION undo_tab_payment_received(UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- Quando o caixa encerra uma mesa "Em fechamento", grava quem recebeu e quem encerrou.
-- Reabrir a comanda limpa o "Em fechamento" (o recebimento antigo fica só na auditoria).
-- Gatilho em vez de mexer em close_tab_atomic / close_tab_with_payment.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_tabs_payment_received()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_table_number INT;
BEGIN
    IF OLD.status = 'OPEN' AND NEW.status = 'CLOSED' AND NEW.payment_received_by IS NOT NULL THEN
        SELECT number INTO v_table_number FROM restaurant_tables WHERE id = NEW.table_id;
        INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
        VALUES (NEW.shift_id, COALESCE(NEW.closed_by, auth.uid()), 'MESA_ENCERRADA_RECEBIDA_GARCOM', 'tabs', NEW.id::TEXT,
                jsonb_build_object('table_number', v_table_number,
                                   'method', NEW.payment_received_method,
                                   'amount', NEW.payment_received_amount,
                                   'total', NEW.total,
                                   'waiter_id', NEW.payment_received_by,
                                   'waiter_name', (SELECT name FROM profiles WHERE id = NEW.payment_received_by),
                                   'received_at', NEW.payment_received_at));
    ELSIF OLD.status <> 'OPEN' AND NEW.status = 'OPEN' THEN
        NEW.payment_received_by := NULL;
        NEW.payment_received_at := NULL;
        NEW.payment_received_method := NULL;
        NEW.payment_received_amount := NULL;
        NEW.payment_received_notes := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tabs_payment_received ON tabs;
CREATE TRIGGER tabs_payment_received
    BEFORE UPDATE OF status ON tabs
    FOR EACH ROW
    EXECUTE FUNCTION trg_tabs_payment_received();

NOTIFY pgrst, 'reload schema';
