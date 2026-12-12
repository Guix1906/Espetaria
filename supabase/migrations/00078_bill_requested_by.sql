-- 00078 (12/12/2026, pedido do dono): grava QUEM pediu a conta da mesa.
-- Antes, request_bill só mudava a mesa para AGUARDANDO_CONTA (sem dizer quem).
-- Agora a comanda guarda bill_requested_by/at e audit_logs ganha "PEDIU_CONTA".
-- Junto com a 00077 (quem recebeu o pagamento) e closed_by (quem encerrou), a comanda conta a história toda.
-- Idempotente: pode rodar de novo sem estragar nada.

ALTER TABLE tabs
    ADD COLUMN IF NOT EXISTS bill_requested_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS bill_requested_at TIMESTAMPTZ;

COMMENT ON COLUMN tabs.bill_requested_by IS 'Quem pediu a conta da mesa (último pedido de conta).';

CREATE OR REPLACE FUNCTION request_bill(p_table_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA']::app_role[]);
    v_tab tabs;
    v_table_number INT;
BEGIN
    UPDATE restaurant_tables
       SET status = 'AGUARDANDO_CONTA', updated_by = v_uid::TEXT
     WHERE id = p_table_id
       AND EXISTS (SELECT 1 FROM tabs WHERE table_id = p_table_id AND status = 'OPEN')
    RETURNING number INTO v_table_number;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Mesa sem comanda aberta.';
    END IF;

    UPDATE tabs
       SET bill_requested_by = v_uid,
           bill_requested_at = now(),
           updated_by = v_uid::TEXT
     WHERE id = (SELECT id FROM tabs WHERE table_id = p_table_id AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1)
    RETURNING * INTO v_tab;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_tab.shift_id, v_uid, 'PEDIU_CONTA', 'tabs', v_tab.id::TEXT,
            jsonb_build_object('table_number', v_table_number, 'total', v_tab.total,
                               'waiter_name', (SELECT name FROM profiles WHERE id = v_uid)));

    IF auto_print_enabled() THEN
        BEGIN
            PERFORM enqueue_bill_print(p_table_id, false);
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'Conta da mesa não foi para a impressão: %', SQLERRM;
        END;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION request_bill(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_bill(UUID) TO authenticated;

-- Reabrir a comanda limpa também o "pediu a conta" (a história antiga fica na auditoria).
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
        NEW.bill_requested_by := NULL;
        NEW.bill_requested_at := NULL;
    END IF;
    RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
