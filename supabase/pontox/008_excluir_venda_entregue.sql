-- Excluir venda do delivery no Financeiro (22/12).
-- Pedido ENTREGUE conta como venda mesmo sem "Marcar pago", mas void_sale só aceitava
-- pedido com paid_at ("Pedido não encontrado ou ainda não pago."), e, com paid_at, a venda
-- continuava no faturamento por seguir entregue. Agora o entregue é anulado (CANCELLED):
-- sai do faturamento, fica no histórico e na auditoria, sem mexer no estoque e sem WhatsApp.
-- paid_at é mantido para o aviso de devolver o que foi pago online.

CREATE OR REPLACE FUNCTION pontox.void_sale(p_channel TEXT, p_id UUID, p_reason TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    v_payment payments;
    v_order delivery_orders;
BEGIN
    IF COALESCE(TRIM(p_reason), '') = '' THEN RAISE EXCEPTION 'Informe o motivo do estorno.'; END IF;

    IF p_channel = 'SALAO' THEN
        SELECT * INTO v_payment FROM payments WHERE id = p_id FOR UPDATE;
        IF NOT FOUND OR v_payment.status <> 'PAID' THEN RAISE EXCEPTION 'Pagamento não encontrado ou já estornado.'; END IF;
        UPDATE payments
           SET status = 'CANCELLED', notes = COALESCE(notes || ' · ', '') || 'Estornado: ' || p_reason
         WHERE id = p_id;
        INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, old_data, new_data)
        VALUES (v_payment.shift_id, v_uid, 'ESTORNAR_VENDA', 'payments', p_id::TEXT,
                jsonb_build_object('amount', v_payment.amount, 'method', v_payment.method, 'tab_id', v_payment.tab_id),
                jsonb_build_object('reason', p_reason));
    ELSIF p_channel = 'DELIVERY' THEN
        SELECT * INTO v_order FROM delivery_orders WHERE id = p_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
        IF v_order.status = 'CANCELLED' THEN RAISE EXCEPTION 'Esta venda já foi excluída.'; END IF;

        IF v_order.status = 'DELIVERED' THEN
            -- Ocupa a vaga do aviso "cancelado": o cliente já recebeu, não deve ser avisado
            INSERT INTO whatsapp_outbox (delivery_order_id, event, phone, status, last_error)
            VALUES (p_id, 'CANCELLED', v_order.phone, 'SKIPPED', 'Venda excluída no Financeiro: cliente não é avisado.')
            ON CONFLICT (delivery_order_id, event) DO NOTHING;
            UPDATE delivery_orders
               SET status = 'CANCELLED', cancel_reason = 'Venda excluída no Financeiro: ' || p_reason, updated_by = v_uid::TEXT
             WHERE id = p_id;
        ELSIF v_order.paid_at IS NOT NULL THEN
            UPDATE delivery_orders SET paid_at = NULL, paid_by = NULL, updated_by = v_uid::TEXT WHERE id = p_id;
        ELSE
            RAISE EXCEPTION 'Este pedido ainda não foi pago nem entregue. Para cancelar, use a tela Delivery.';
        END IF;

        INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, old_data, new_data)
        VALUES (v_order.shift_id, v_uid, 'ESTORNAR_VENDA', 'delivery_orders', p_id::TEXT,
                jsonb_build_object('total', v_order.total, 'method', v_order.payment_method,
                                   'status', v_order.status, 'paid_at', v_order.paid_at),
                jsonb_build_object('reason', p_reason));
    ELSE
        RAISE EXCEPTION 'Canal inválido.';
    END IF;
END;
$function$;