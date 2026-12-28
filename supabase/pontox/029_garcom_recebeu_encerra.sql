-- 029 (28/12, pedido do dono, SÓ no Sanduba): garçom marcou que recebeu tudo o que faltava = a conta é
-- encerrada e a mesa fica livre na hora, sem a operadora conferir.
-- Substitui, no Sanduba, a regra de 11/12 ("mesa só fecha no caixa"); na Sabor da Carne ela continua.
-- O valor precisa ser exatamente o que falta: se a mesa pediu algo no meio, só marca e o caixa resolve, como antes.
-- Reabrir continua só com Gerente/Master (Caixa → Encerradas).

CREATE OR REPLACE FUNCTION pontox.mark_tab_payment_received(p_tab_id uuid, p_method pontox.payment_method, p_amount numeric DEFAULT NULL::numeric, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'GARCOM', 'CAIXA']::app_role[]);
    v_tab tabs;
    v_table_number INT;
    v_amount NUMERIC(10, 2);
    v_paid NUMERIC(10, 2);
    v_due NUMERIC(10, 2);
    v_name TEXT;
    v_notes TEXT := NULLIF(TRIM(COALESCE(p_notes, '')), '');
BEGIN
    IF p_method IS NULL THEN
        RAISE EXCEPTION 'Informe a forma de pagamento.';
    END IF;

    SELECT * INTO v_tab FROM tabs WHERE id = p_tab_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Comanda não encontrada.';
    END IF;
    -- Internet oscilou e o celular mandou de novo: já está encerrada por ele mesmo, não é erro
    IF v_tab.status = 'CLOSED' AND v_tab.payment_received_by = v_uid AND v_tab.closed_by = v_uid
       AND v_tab.closed_at > now() - INTERVAL '30 minutes' THEN
        RETURN to_jsonb(v_tab);
    END IF;
    IF v_tab.status <> 'OPEN' THEN
        RAISE EXCEPTION 'Esta comanda já foi encerrada pelo caixa.';
    END IF;

    SELECT COALESCE(SUM(amount), 0) INTO v_paid FROM payments WHERE tab_id = p_tab_id AND status = 'PAID';
    v_due := v_tab.total - v_paid;
    v_amount := ROUND(COALESCE(p_amount, v_due), 2);
    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'O valor recebido deve ser maior que zero.';
    END IF;

    UPDATE tabs
       SET payment_received_by = v_uid,
           payment_received_at = now(),
           payment_received_method = p_method,
           payment_received_amount = v_amount,
           payment_received_notes = v_notes,
           updated_by = v_uid::TEXT
     WHERE id = p_tab_id
    RETURNING * INTO v_tab;

    SELECT name INTO v_name FROM profiles WHERE id = v_uid;
    SELECT number INTO v_table_number FROM restaurant_tables WHERE id = v_tab.table_id;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_tab.shift_id, v_uid, 'GARCOM_RECEBEU_PAGAMENTO', 'tabs', p_tab_id::TEXT,
            jsonb_build_object('table_number', v_table_number, 'method', p_method, 'amount', v_amount,
                               'total', v_tab.total, 'waiter_name', v_name, 'notes', v_notes));

    -- A conta mudou enquanto ele recebia: não encerra com valor errado, vai para a fila do caixa
    IF v_amount <> v_due THEN
        UPDATE restaurant_tables
           SET status = 'AGUARDANDO_CONTA', updated_by = v_uid::TEXT
         WHERE id = v_tab.table_id AND status <> 'AGUARDANDO_CONTA';
        RETURN to_jsonb(v_tab);
    END IF;

    INSERT INTO payments (id, shift_id, tab_id, amount, method, status, notes, received_by, paid_at)
    VALUES (gen_random_uuid(), v_tab.shift_id, p_tab_id, v_amount, p_method, 'PAID',
            CONCAT_WS(' • ', v_notes, 'Recebido pelo garçom ' || v_name), v_uid, now());

    UPDATE tabs
       SET status = 'CLOSED', closed_by = v_uid, closed_at = now(), updated_by = v_uid::TEXT
     WHERE id = p_tab_id
    RETURNING * INTO v_tab;

    UPDATE orders SET status = 'CLOSED', updated_by = v_uid::TEXT WHERE tab_id = p_tab_id AND status <> 'CANCELLED';

    UPDATE order_items
       SET status = 'DELIVERED', delivered_at = COALESCE(delivered_at, now()), updated_at = now(), updated_by = v_uid::TEXT
     WHERE order_id IN (SELECT id FROM orders WHERE tab_id = p_tab_id)
       AND status IN ('RECEIVED', 'IN_PREPARATION', 'READY');

    UPDATE restaurant_tables SET status = 'LIVRE', updated_by = v_uid::TEXT WHERE id = v_tab.table_id;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_tab.shift_id, v_uid, 'ENCERRAMENTO_COMANDA', 'tabs', p_tab_id::TEXT,
            jsonb_build_object('total', v_tab.total, 'paid', v_paid + v_amount, 'method', p_method, 'by_waiter', true));

    RETURN to_jsonb(v_tab);
END;
$function$;
