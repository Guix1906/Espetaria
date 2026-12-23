-- Sanduba do Del (só schema pontox), 23/12: o garçom pode lançar um pagamento parcial pelo celular.
-- Ele nunca passa do que falta na conta. Encerrar a mesa, tirar pagamento e dar desconto continuam só no caixa.
CREATE OR REPLACE FUNCTION pontox.add_payment_atomic(p_payment_id uuid, p_tab_id uuid, p_amount numeric, p_method pontox.payment_method, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA', 'GARCOM']::app_role[]);
    v_tab tabs;
    v_payment payments;
    v_due NUMERIC(10, 2);
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'O valor do pagamento deve ser maior que zero.';
    END IF;

    SELECT * INTO v_tab FROM tabs WHERE id = p_tab_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comanda não encontrada.';
    END IF;
    IF v_tab.status <> 'OPEN' THEN
        RAISE EXCEPTION 'Comanda já encerrada.';
    END IF;

    IF current_user_role() = 'GARCOM' THEN
        SELECT v_tab.total - COALESCE(SUM(amount), 0) INTO v_due FROM payments WHERE tab_id = p_tab_id AND status = 'PAID' AND id IS DISTINCT FROM p_payment_id;
        IF ROUND(p_amount, 2) > v_due THEN
            RAISE EXCEPTION 'O valor passa do que falta pagar (R$ %).', REPLACE(GREATEST(v_due, 0)::TEXT, '.', ',');
        END IF;
    END IF;

    INSERT INTO payments (id, shift_id, tab_id, amount, method, status, notes, received_by)
    VALUES (COALESCE(p_payment_id, gen_random_uuid()), v_tab.shift_id, p_tab_id, ROUND(p_amount, 2),
            p_method, 'PAID', p_notes, v_uid)
    RETURNING * INTO v_payment;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_tab.shift_id, v_uid, 'REGISTRAR_PAGAMENTO', 'payments', v_payment.id::TEXT,
            jsonb_build_object('tab_id', p_tab_id, 'amount', v_payment.amount, 'method', p_method));

    RETURN to_jsonb(v_payment);
END;
$function$;
