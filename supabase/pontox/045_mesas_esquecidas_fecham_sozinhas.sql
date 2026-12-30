-- Sanduba do Del (schema pontox), 30/12, pedido do dono: "os garçons esquecem de registrar os recebimentos e fechamentos das mesas".
-- Toda madrugada, das 1h às 5h50 (horário da loja), a mesa que ficou aberta e está parada há 90 minutos fecha sozinha:
-- o que falta receber entra como PIX (mesma regra do "Encerrar turno", de 03/12) e a mesa fica livre.
-- Se o garçom já tinha marcado "Recebi o pagamento", vale a forma que ele marcou, no nome dele.
-- A venda conta na data do último movimento da mesa (a noite em que ela foi atendida), não na hora do fechamento.
-- Engano se desfaz em Caixa → Encerradas → Reabrir. Mesa sem nenhum item continua com o release_idle_empty_tabs.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION pontox.close_forgotten_tabs(p_idle_minutes INT DEFAULT 90)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE
    v_tab tabs;
    v_count INT := 0;
    v_last TIMESTAMPTZ;
    v_paid NUMERIC(10, 2);
    v_due NUMERIC(10, 2);
    v_method payment_method;
    v_receiver UUID;
    v_waiter TEXT;
    v_number INT;
BEGIN
    IF p_idle_minutes < 30 THEN
        RAISE EXCEPTION 'Espere pelo menos 30 minutos sem movimento para fechar uma mesa sozinho.';
    END IF;

    FOR v_tab IN
        SELECT t.* FROM tabs t
         WHERE t.status = 'OPEN'
           AND EXISTS (SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.id
                        WHERE o.tab_id = t.id AND oi.status <> 'CANCELLED')
         ORDER BY t.opened_at
         FOR UPDATE OF t SKIP LOCKED
    LOOP
        -- GREATEST ignora os vazios
        v_last := GREATEST(v_tab.opened_at, v_tab.bill_requested_at, v_tab.payment_received_at,
                           (SELECT MAX(created_at) FROM orders WHERE tab_id = v_tab.id),
                           (SELECT MAX(paid_at) FROM payments WHERE tab_id = v_tab.id AND status = 'PAID'));
        CONTINUE WHEN v_last > NOW() - make_interval(mins => p_idle_minutes);

        -- Uma mesa com problema não impede as outras de fecharem
        BEGIN
            SELECT COALESCE(SUM(amount), 0) INTO v_paid FROM payments WHERE tab_id = v_tab.id AND status = 'PAID';
            v_due := v_tab.total - v_paid;
            v_method := COALESCE(v_tab.payment_received_method, 'PIX');
            v_receiver := COALESCE(v_tab.payment_received_by, (SELECT opened_by FROM shifts WHERE id = v_tab.shift_id));
            v_waiter := (SELECT name FROM profiles WHERE id = v_tab.payment_received_by);
            v_number := (SELECT number FROM restaurant_tables WHERE id = v_tab.table_id);

            IF v_due > 0 THEN
                INSERT INTO payments (id, shift_id, tab_id, amount, method, status, notes, received_by, paid_at)
                VALUES (gen_random_uuid(), v_tab.shift_id, v_tab.id, v_due, v_method, 'PAID',
                        CONCAT_WS(' • ', 'Fechamento automático da madrugada', 'Recebido pelo garçom ' || v_waiter), v_receiver, v_last);
            END IF;

            UPDATE tabs SET status = 'CLOSED', closed_by = NULL, closed_at = v_last, updated_by = 'sistema' WHERE id = v_tab.id;
            UPDATE orders SET status = 'CLOSED', updated_by = 'sistema' WHERE tab_id = v_tab.id AND status <> 'CANCELLED';
            UPDATE order_items SET status = 'DELIVERED', delivered_at = COALESCE(delivered_at, NOW()), updated_by = 'sistema'
             WHERE order_id IN (SELECT id FROM orders WHERE tab_id = v_tab.id) AND status IN ('RECEIVED', 'IN_PREPARATION', 'READY');
            UPDATE restaurant_tables SET status = 'LIVRE', updated_by = 'sistema'
             WHERE id = v_tab.table_id
               AND NOT EXISTS (SELECT 1 FROM tabs WHERE table_id = v_tab.table_id AND status = 'OPEN');

            INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
            VALUES (v_tab.shift_id, NULL, 'MESA_ESQUECIDA_FECHADA_SOZINHA', 'tabs', v_tab.id::TEXT,
                    jsonb_build_object('table_number', v_number, 'total', v_tab.total, 'paid_before', v_paid, 'amount', GREATEST(v_due, 0),
                                       'method', v_method, 'opened_by', (SELECT name FROM profiles WHERE id = v_tab.opened_by),
                                       'last_activity', v_last, 'reason', 'Ninguém registrou o recebimento da mesa'));
            v_count := v_count + 1;
        EXCEPTION WHEN OTHERS THEN
            IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action = 'FECHAMENTO_AUTOMATICO_FALHOU' AND entity_id = v_tab.id::TEXT) THEN
                INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
                VALUES (v_tab.shift_id, NULL, 'FECHAMENTO_AUTOMATICO_FALHOU', 'tabs', v_tab.id::TEXT, jsonb_build_object('reason', SQLERRM));
            END IF;
        END;
    END LOOP;
    RETURN v_count;
END;
$$;

-- Só o relógio do banco chama; ninguém fecha mesa por aqui pela internet
REVOKE ALL ON FUNCTION pontox.close_forgotten_tabs(INT) FROM PUBLIC, anon, authenticated;

-- O relógio do banco é em UTC: 4h às 8h50 = 1h às 5h50 na loja
SELECT cron.schedule('pontox-fechar-mesas-esquecidas', '*/10 4-8 * * *', 'SELECT pontox.close_forgotten_tabs(90)');
COMMIT;
SELECT 'MESAS_ESQUECIDAS_045_OK' AS resultado;