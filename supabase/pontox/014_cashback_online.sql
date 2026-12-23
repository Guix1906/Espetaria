-- ============================================================================
-- SANDUBA DO DEL (só schema pontox), 23/12: CASHBACK SIMPLES, com as regras do Anota AI
--  * 1% dos produtos (sem a entrega e já sem o cashback usado), só em pedido PAGO ONLINE e CONCLUÍDO.
--  * O saldo vale 15 dias; cada pedido concluído que gera cashback renova o prazo do saldo inteiro.
--  * O cliente usa ao finalizar o pedido, sempre o saldo todo (sobra no mínimo R$ 1,00 de produtos a pagar).
--  * Desligar não apaga o saldo: só para de gerar.
--  * Cada pedido guarda quanto gerou e quanto usou: mudar a regra depois não mexe no que já aconteceu.
-- A mesma conta do saldo está em src/features/loyalty/loyalty.ts (cashbackLedger, testada).
-- Idempotente. NÃO mexe na Sabor da Carne.
-- ============================================================================
BEGIN;

ALTER TABLE pontox.delivery_orders ADD COLUMN IF NOT EXISTS cashback_used NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE pontox.delivery_orders ADD COLUMN IF NOT EXISTS cashback_earned NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE pontox.loyalty_redemptions ADD COLUMN IF NOT EXISTS delivery_order_id UUID;

-- 1. Pedido concluído gera cashback -----------------------------------------------------------
CREATE OR REPLACE FUNCTION pontox.trg_cashback_earn()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
DECLARE v_cfg JSONB := (SELECT loyalty FROM restaurant_settings LIMIT 1);
BEGIN
    IF NEW.status = 'DELIVERED' AND OLD.status IS DISTINCT FROM 'DELIVERED'
       AND COALESCE((v_cfg->>'cashback_enabled')::BOOLEAN, false)
       AND (NOT COALESCE((v_cfg->>'cashback_online_only')::BOOLEAN, true)
            OR (NEW.paid_at IS NOT NULL AND NEW.pix_provider_id IS NOT NULL)) THEN
        NEW.cashback_earned := ROUND(GREATEST(NEW.subtotal - NEW.cashback_used, 0) * COALESCE((v_cfg->>'cashback_pct')::NUMERIC, 0) / 100, 2);
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS cashback_earn ON pontox.delivery_orders;
CREATE TRIGGER cashback_earn BEFORE UPDATE OF status ON pontox.delivery_orders FOR EACH ROW EXECUTE FUNCTION pontox.trg_cashback_earn();

-- 2. Pedido cancelado devolve o cashback usado nele -------------------------------------------
CREATE OR REPLACE FUNCTION pontox.trg_cashback_refund()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
BEGIN
    UPDATE loyalty_redemptions SET voided_at = NOW() WHERE delivery_order_id = NEW.id AND voided_at IS NULL;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS cashback_refund ON pontox.delivery_orders;
CREATE TRIGGER cashback_refund AFTER UPDATE OF status ON pontox.delivery_orders FOR EACH ROW
    WHEN (NEW.status = 'CANCELLED' AND OLD.status IS DISTINCT FROM 'CANCELLED') EXECUTE FUNCTION pontox.trg_cashback_refund();

-- 3. Saldo de um WhatsApp ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pontox.cashback_state(p_phone TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pontox, extensions AS $$
DECLARE
    v_phone TEXT := regexp_replace(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '');
    v_days INT := GREATEST(COALESCE((SELECT (loyalty->>'cashback_days')::INT FROM restaurant_settings LIMIT 1), 15), 1);
    v_balance NUMERIC := 0;
    v_expires TIMESTAMPTZ;
    e RECORD;
BEGIN
    FOR e IN
        SELECT COALESCE(delivered_at, created_at) AS at, cashback_earned AS amount FROM delivery_orders
         WHERE status = 'DELIVERED' AND cashback_earned > 0
           AND regexp_replace(regexp_replace(phone, '\D', '', 'g'), '^55(?=\d{10,11}$)', '') = v_phone
        UNION ALL
        SELECT created_at, -amount FROM loyalty_redemptions WHERE phone = v_phone AND kind = 'CASHBACK' AND voided_at IS NULL
        ORDER BY 1, 2 DESC
    LOOP
        IF v_expires IS NOT NULL AND e.at >= v_expires THEN v_balance := 0; END IF;
        v_balance := GREATEST(v_balance + e.amount, 0);
        IF e.amount > 0 THEN v_expires := e.at + make_interval(days => v_days); END IF;
    END LOOP;
    IF v_expires IS NULL OR NOW() >= v_expires THEN v_balance := 0; END IF;
    RETURN jsonb_build_object('balance', v_balance, 'expires_at', CASE WHEN v_balance > 0 THEN v_expires END);
END $$;
REVOKE ALL ON FUNCTION pontox.cashback_state(TEXT) FROM PUBLIC, anon, authenticated;

-- 4. Usa o saldo no pedido que acabou de ser criado (chamada só por place_delivery_order) -------
CREATE OR REPLACE FUNCTION pontox.apply_cashback(p_order_id UUID, p_expected NUMERIC)
RETURNS pontox.delivery_orders LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
DECLARE
    v_order delivery_orders;
    v_phone TEXT;
    v_use NUMERIC(10,2);
BEGIN
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id FOR UPDATE;
    v_phone := regexp_replace(regexp_replace(v_order.phone, '\D', '', 'g'), '^55(?=\d{10,11}$)', '');
    -- Dois pedidos ao mesmo tempo não gastam o mesmo saldo
    PERFORM pg_advisory_xact_lock(hashtext('cashback:' || v_phone));
    v_use := LEAST((cashback_state(v_phone)->>'balance')::NUMERIC, GREATEST(v_order.subtotal - 1, 0));
    IF v_use IS DISTINCT FROM ROUND(p_expected, 2) THEN
        RAISE EXCEPTION 'Seu saldo de cashback mudou. Confira o total e envie de novo.';
    END IF;
    IF v_use > 0 THEN
        INSERT INTO loyalty_redemptions (phone, kind, amount, order_ref, delivery_order_id)
        VALUES (v_phone, 'CASHBACK', v_use, v_order.order_number::TEXT, v_order.id);
        UPDATE delivery_orders SET cashback_used = v_use, total = subtotal + delivery_fee - v_use
         WHERE id = p_order_id RETURNING * INTO v_order;
    END IF;
    RETURN v_order;
END $$;
REVOKE ALL ON FUNCTION pontox.apply_cashback(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;

-- 5. Pedido do cardápio e acompanhamento: acrescenta o cashback às funções que já existem --------
DO $mig$
DECLARE v_def TEXT; v_new TEXT; v_anchor TEXT;
BEGIN
    v_def := pg_get_functiondef('pontox.place_delivery_order(jsonb)'::regprocedure);
    IF v_def NOT LIKE '%apply_cashback%' THEN
        v_anchor := '    -- Sem PIX automático: cupons na hora.';
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'place_delivery_order mudou: ponto 1 não encontrado'; END IF;
        v_new := replace(v_def, v_anchor,
            '    -- "Quero usar meu cashback" (014)' || chr(10) ||
            '    IF COALESCE((p_order->>''cashback'')::NUMERIC, 0) > 0 THEN' || chr(10) ||
            '        v_order := apply_cashback(v_order.id, (p_order->>''cashback'')::NUMERIC);' || chr(10) ||
            '    END IF;' || chr(10) || chr(10) || v_anchor);
        v_anchor := '''delivery_fee'', v_order.delivery_fee,';
        IF (length(v_new) - length(replace(v_new, v_anchor, ''))) / length(v_anchor) <> 2 THEN RAISE EXCEPTION 'place_delivery_order mudou: ponto 2 não encontrado'; END IF;
        v_new := replace(v_new, v_anchor, v_anchor || ' ''cashback_used'', v_order.cashback_used,');
        EXECUTE v_new;
    END IF;

    v_def := pg_get_functiondef('pontox.get_delivery_tracking(uuid)'::regprocedure);
    IF v_def NOT LIKE '%cashback_used%' THEN
        v_anchor := '''delivery_fee'', o.delivery_fee,';
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'get_delivery_tracking mudou'; END IF;
        EXECUTE replace(v_def, v_anchor, v_anchor || ' ''cashback_used'', o.cashback_used,');
    END IF;
END $mig$;

-- 6. Cartão e cashback no cardápio (o cartão de compras e o cashback ligam separados) -------------
CREATE OR REPLACE FUNCTION pontox.get_loyalty_card(p_phone TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pontox, extensions AS $$
DECLARE
    v_phone TEXT := regexp_replace(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '');
    v_cfg JSONB := (SELECT loyalty FROM restaurant_settings LIMIT 1);
    v_stamps BOOLEAN := COALESCE((v_cfg->>'enabled')::BOOLEAN, false);
    v_cash JSONB;
BEGIN
    IF v_cfg IS NULL OR length(v_phone) < 10 THEN RETURN jsonb_build_object('enabled', v_stamps); END IF;
    v_cash := cashback_state(v_phone) || jsonb_build_object(
        'enabled', COALESCE((v_cfg->>'cashback_enabled')::BOOLEAN, false),
        'pct', COALESCE((v_cfg->>'cashback_pct')::NUMERIC, 0),
        'days', COALESCE((v_cfg->>'cashback_days')::INT, 15),
        'min_use', COALESCE((v_cfg->>'cashback_min_use')::NUMERIC, 0),
        'online_only', COALESCE((v_cfg->>'cashback_online_only')::BOOLEAN, true));
    IF NOT v_stamps THEN RETURN jsonb_build_object('enabled', false, 'cashback', v_cash); END IF;
    RETURN jsonb_build_object(
        'enabled', true,
        'config', v_cfg,
        'cashback', v_cash,
        'orders', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('at', o.created_at, 'subtotal', o.subtotal, 'type', o.order_type,
                                                'status', o.status, 'paid', o.paid_at IS NOT NULL) ORDER BY o.created_at)
              FROM delivery_orders o
             WHERE regexp_replace(regexp_replace(o.phone, '\D', '', 'g'), '^55(?=\d{10,11}$)', '') = v_phone
               AND o.status <> 'CANCELLED' AND o.created_at > NOW() - INTERVAL '400 days'), '[]'::jsonb),
        'uses', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'reward_at', r.reward_at, 'cycle_no', r.cycle_no,
                                                'amount', r.amount, 'at', r.created_at))
              FROM loyalty_redemptions r WHERE r.phone = v_phone AND r.voided_at IS NULL), '[]'::jsonb));
END $$;

-- 7. Uso ligado a um pedido só volta cancelando o pedido (senão o cliente ficaria com o desconto e o saldo)
CREATE OR REPLACE FUNCTION pontox.void_loyalty_use(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
BEGIN
    PERFORM require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    IF EXISTS (SELECT 1 FROM loyalty_redemptions WHERE id = p_id AND delivery_order_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Este cashback foi usado em um pedido do cardápio: ele volta sozinho se o pedido for cancelado.';
    END IF;
    UPDATE loyalty_redemptions SET voided_at = NOW() WHERE id = p_id AND voided_at IS NULL;
    IF FOUND THEN
        INSERT INTO audit_logs (action, entity_type, entity_id) VALUES ('FIDELIDADE_USO_DESFEITO', 'loyalty_redemptions', p_id::TEXT);
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT 'CASHBACK_OK' AS resultado;
