-- Sanduba do Del (schema pontox), 30/12, pedido do dono: depois de fechar as mesas esquecidas, o turno também se encerra sozinho.
-- Mesmo resultado do botão "Encerrar turno" (close_shift), com três cuidados:
--   1. só com a loja parada há 90 minutos e nenhuma comanda aberta (se uma mesa não fechou, o turno espera);
--   2. entrega ou retirada que ninguém confirmou é finalizada na data em que saiu ou foi pedida, sem mensagem ao cliente;
--   3. ninguém contou a gaveta: cash_drawer_end fica vazio ("—" em Relatórios → Turnos) e o esperado vai anotado.
-- Para vender no dia seguinte é preciso abrir o turno: sem turno aberto o cardápio não recebe pedido.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION pontox.close_idle_shift(p_idle_minutes INT DEFAULT 90)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE
    v_shift shifts;
    v_count INT := 0;
    v_deliveries INT;
    v_salon NUMERIC;
    v_delivery NUMERIC;
    v_cash NUMERIC;
    v_notes TEXT;
BEGIN
    IF p_idle_minutes < 30 THEN
        RAISE EXCEPTION 'Espere pelo menos 30 minutos sem movimento para encerrar o turno sozinho.';
    END IF;

    FOR v_shift IN SELECT * FROM shifts WHERE status = 'ABERTO' ORDER BY opened_at FOR UPDATE SKIP LOCKED LOOP
        CONTINUE WHEN EXISTS (SELECT 1 FROM tabs WHERE shift_id = v_shift.id AND status = 'OPEN');
        CONTINUE WHEN GREATEST(v_shift.opened_at,
                               (SELECT MAX(opened_at) FROM tabs WHERE shift_id = v_shift.id),
                               (SELECT MAX(created_at) FROM orders WHERE shift_id = v_shift.id),
                               (SELECT MAX(paid_at) FROM payments WHERE shift_id = v_shift.id),
                               (SELECT MAX(GREATEST(created_at, ready_at, dispatched_at, delivered_at)) FROM delivery_orders WHERE shift_id = v_shift.id))
                      > NOW() - make_interval(mins => p_idle_minutes);

        -- O aviso "entregue" nasce já dispensado: ninguém recebe mensagem de madrugada
        INSERT INTO whatsapp_outbox (delivery_order_id, event, phone, status, last_error)
        SELECT id, 'DELIVERED', phone, 'SKIPPED', 'Finalizado no encerramento automático do turno.' FROM delivery_orders
         WHERE shift_id = v_shift.id AND status IN ('OUT_FOR_DELIVERY', 'READY', 'PREPARING', 'CONFIRMED') AND phone IS NOT NULL
        ON CONFLICT (delivery_order_id, event) DO NOTHING;

        UPDATE delivery_orders
           SET status = 'DELIVERED', delivered_at = COALESCE(delivered_at, dispatched_at, created_at), updated_by = 'sistema'
         WHERE shift_id = v_shift.id AND status IN ('OUT_FOR_DELIVERY', 'READY', 'PREPARING', 'CONFIRMED');
        GET DIAGNOSTICS v_deliveries = ROW_COUNT;

        SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(amount) FILTER (WHERE method = 'DINHEIRO'), 0) INTO v_salon, v_cash
          FROM payments WHERE shift_id = v_shift.id AND status = 'PAID';
        SELECT COALESCE(SUM(total), 0), v_cash + COALESCE(SUM(total) FILTER (WHERE payment_method = 'DINHEIRO'), 0) INTO v_delivery, v_cash
          FROM delivery_orders WHERE shift_id = v_shift.id AND status = 'DELIVERED';
        v_cash := v_cash + v_shift.cash_drawer_start + COALESCE((
            SELECT SUM(CASE WHEN kind = 'RECEBER' THEN amount ELSE -amount END) FROM finance_entries
             WHERE shift_id = v_shift.id AND paid_at IS NOT NULL AND payment_method = 'DINHEIRO'), 0);
        v_notes := format('Encerrado sozinho de madrugada. Salão R$ %s, delivery R$ %s. Dinheiro esperado na gaveta: R$ %s (ninguém conferiu).',
                          replace(v_salon::NUMERIC(12, 2)::TEXT, '.', ','), replace(v_delivery::NUMERIC(12, 2)::TEXT, '.', ','),
                          replace(v_cash::NUMERIC(12, 2)::TEXT, '.', ','));

        UPDATE shifts
           SET status = 'FECHADO', closed_by = NULL, closed_at = NOW(), closing_notes = v_notes, cash_drawer_end = NULL,
               updated_by = 'sistema', version = version + 1
         WHERE id = v_shift.id;

        INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
        VALUES (v_shift.id, NULL, 'FECHAMENTO_TURNO', 'shifts', v_shift.id::TEXT,
                jsonb_build_object('automatic', true, 'notes', v_notes, 'reason', v_notes, 'salon_total', v_salon, 'delivery_total', v_delivery,
                                   'cash_expected', v_cash, 'cash_drawer_end', NULL, 'deliveries_finished', v_deliveries));
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION pontox.close_idle_shift(INT) FROM PUBLIC, anon, authenticated;

-- Mesmo relógio das mesas esquecidas (1h às 5h50 na loja): primeiro as mesas, depois o turno
SELECT cron.schedule('pontox-fechar-mesas-esquecidas', '*/10 4-8 * * *', 'SELECT pontox.close_forgotten_tabs(90); SELECT pontox.close_idle_shift(90);');
COMMIT;
SELECT 'TURNO_SOZINHO_046_OK' AS resultado;