-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): PAGAMENTO ONLINE OBRIGATÓRIO NO DELIVERY
--  Com restaurant_settings.pix_auto_enabled LIGADO, pedido do cardápio:
--   * PIX e cartão online nascem AWAITING_PAYMENT (sem cupom e sem produção) e só são
--     liberados por release_online_payment, chamada pela Edge Function pagamento-online
--     depois que o Mercado Pago confirma;
--   * dinheiro segue direto para o preparo (paga na entrega);
--   * cartão na maquininha deixa de ser aceito.
--  DESLIGADO: tudo continua como antes.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente: pode rodar mais de uma vez.
-- ============================================================================
BEGIN;

-- 1. Formas de pagamento: CARTAO_ONLINE vira CREDITO/DEBITO quando o pagamento cai --------
ALTER TABLE pontox.delivery_orders DROP CONSTRAINT IF EXISTS delivery_orders_payment_method_check;
ALTER TABLE pontox.delivery_orders ADD CONSTRAINT delivery_orders_payment_method_check
    CHECK (payment_method IN ('PIX', 'DINHEIRO', 'CARTAO_ENTREGA', 'CARTAO_ONLINE', 'CREDITO', 'DEBITO'));

-- O PIX do Mercado Pago vale no mínimo 30 minutos
UPDATE pontox.restaurant_settings SET pix_auto_minutes = 30 WHERE pix_auto_minutes < 30;

-- 2. Ajustes pontuais nas funções existentes. Se o texto esperado não estiver lá, para tudo. --
CREATE OR REPLACE FUNCTION pg_temp.patch_fn(p_fn regprocedure, p_old TEXT, p_new TEXT) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE v_def TEXT := pg_get_functiondef(p_fn);
BEGIN
    IF position(p_new IN v_def) > 0 THEN RETURN; END IF;
    IF position(p_old IN v_def) = 0 THEN RAISE EXCEPTION 'Trecho não encontrado em %: %', p_fn, p_old; END IF;
    EXECUTE replace(v_def, p_old, p_new);
END $$;

SELECT pg_temp.patch_fn('pontox.place_delivery_order(jsonb)',
    $q$IF v_payment NOT IN ('PIX', 'DINHEIRO', 'CARTAO_ENTREGA') THEN RAISE EXCEPTION 'Forma de pagamento inválida.'; END IF;$q$,
    $q$IF v_payment IS NULL OR v_payment NOT IN ('PIX', 'DINHEIRO', 'CARTAO_ENTREGA', 'CARTAO_ONLINE') THEN RAISE EXCEPTION 'Forma de pagamento inválida.'; END IF;
    IF v_payment = 'CARTAO_ENTREGA' AND COALESCE((SELECT pix_auto_enabled FROM restaurant_settings LIMIT 1), false) THEN
        RAISE EXCEPTION 'O cartão agora é pago online. Atualize a página e escolha a forma de pagamento de novo.';
    END IF;
    IF v_payment = 'CARTAO_ONLINE' AND NOT COALESCE((SELECT pix_auto_enabled FROM restaurant_settings LIMIT 1), false) THEN
        RAISE EXCEPTION 'Pagamento online indisponível agora. Escolha outra forma de pagamento.';
    END IF;$q$);
SELECT pg_temp.patch_fn('pontox.place_delivery_order(jsonb)',
    $q$v_awaiting := v_payment = 'PIX' AND$q$,
    $q$v_awaiting := v_payment IN ('PIX', 'CARTAO_ONLINE') AND$q$);

-- 3 minutos além do prazo do Mercado Pago, para o aviso de um pagamento feito no fim chegar
SELECT pg_temp.patch_fn('pontox.expire_unpaid_pix_orders()', 'mins => GREATEST(v_minutes, 5)', 'mins => GREATEST(v_minutes, 30) + 3');
SELECT pg_temp.patch_fn('pontox.expire_unpaid_pix_orders()', 'PIX não pago no prazo', 'Pagamento não feito no prazo');

-- Ninguém libera na mão pedido que espera o Mercado Pago, nem desfaz pagamento online
SELECT pg_temp.patch_fn('pontox.mark_delivery_paid(uuid,boolean)',
    $q$IF v_was_awaiting AND NOT p_paid THEN RAISE EXCEPTION 'Pedido ainda não foi pago.'; END IF;$q$,
    $q$IF v_was_awaiting THEN RAISE EXCEPTION 'Este pedido só é liberado quando o Mercado Pago confirmar o pagamento.'; END IF;
    IF NOT p_paid AND EXISTS (SELECT 1 FROM delivery_orders WHERE id = p_order_id AND paid_at IS NOT NULL AND pix_provider_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Pedido pago online: a devolução é feita no Mercado Pago.';
    END IF;$q$);
SELECT pg_temp.patch_fn('pontox.update_delivery_status(uuid,text,text)',
    'Pedido aguardando o PIX. Use "PIX recebido" depois de conferir o pagamento.',
    'Pedido aguardando o pagamento. Ele é liberado sozinho quando o Mercado Pago confirmar.');

-- Corrigir venda do delivery também aceita débito e crédito
SELECT pg_temp.patch_fn('pontox.adjust_sale(text,uuid,text,text)',
    $q$IF p_method NOT IN ('PIX', 'DINHEIRO', 'CARTAO_ENTREGA') THEN$q$,
    $q$IF p_method NOT IN ('PIX', 'DINHEIRO', 'CARTAO_ENTREGA', 'CREDITO', 'DEBITO') THEN$q$);

-- Cartão aprovado: o cliente recebe "pedido recebido" (no PIX continua "PIX confirmado")
SELECT pg_temp.patch_fn('pontox.trg_queue_delivery_whatsapp()',
    $q$    ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'CANCELLED' THEN$q$,
    $q$    ELSIF OLD.status = 'AWAITING_PAYMENT' AND NEW.status = 'PREPARING' AND NEW.payment_method <> 'PIX' THEN
        v_event := 'CONFIRMED';
    ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'CANCELLED' THEN$q$);

-- 3. Pagamento confirmado pelo Mercado Pago (só a Edge Function) ---------------------------
CREATE OR REPLACE FUNCTION pontox.release_online_payment(p_order_id UUID, p_provider_id TEXT, p_amount NUMERIC, p_method TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pontox, extensions
AS $$
DECLARE
    v_order delivery_orders;
    v_method TEXT;
BEGIN
    IF COALESCE(p_provider_id, '') = '' THEN RAISE EXCEPTION 'Pagamento sem identificação.'; END IF;
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
    IF p_amount IS NULL OR p_amount + 0.01 < v_order.total THEN
        RAISE EXCEPTION 'Valor pago (%) menor que o total do pedido (%).', p_amount, v_order.total;
    END IF;
    v_method := CASE WHEN p_method IN ('PIX', 'CREDITO', 'DEBITO', 'CARTAO_ONLINE') THEN p_method ELSE v_order.payment_method END;

    IF v_order.status = 'AWAITING_PAYMENT' THEN
        UPDATE delivery_orders
           SET status = 'PREPARING', paid_at = NOW(), confirmed_at = NOW(), payment_method = v_method,
               pix_provider_id = p_provider_id, updated_by = 'MERCADO_PAGO'
         WHERE id = p_order_id RETURNING * INTO v_order;
        PERFORM enqueue_delivery_production(p_order_id);
        INSERT INTO audit_logs (shift_id, action, entity_type, entity_id, new_data)
        VALUES (v_order.shift_id, 'DELIVERY_PAGO_ONLINE', 'delivery_orders', p_order_id::TEXT,
                jsonb_build_object('total', v_order.total, 'method', v_method, 'provider_id', p_provider_id));
        RETURN jsonb_build_object('released', true, 'status', v_order.status);
    END IF;

    -- Aviso repetido do mesmo pagamento: nada a fazer
    IF v_order.paid_at IS NOT NULL AND v_order.pix_provider_id = p_provider_id THEN
        RETURN jsonb_build_object('released', false, 'status', v_order.status);
    END IF;

    -- Pagou duas vezes (dois pagamentos diferentes): fica registrado para devolver
    IF v_order.paid_at IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action = 'PAGAMENTO_ONLINE_DUPLICADO' AND entity_id = p_order_id::TEXT
                          AND new_data->>'provider_id' = p_provider_id) THEN
            INSERT INTO audit_logs (shift_id, action, entity_type, entity_id, new_data)
            VALUES (v_order.shift_id, 'PAGAMENTO_ONLINE_DUPLICADO', 'delivery_orders', p_order_id::TEXT,
                    jsonb_build_object('amount', p_amount, 'provider_id', p_provider_id, 'order_number', v_order.order_number));
        END IF;
        RETURN jsonb_build_object('released', false, 'status', v_order.status, 'duplicate', true);
    END IF;

    -- Pago depois de cancelado: não volta para a produção (o estoque já foi devolvido); a equipe devolve o dinheiro
    UPDATE delivery_orders SET paid_at = NOW(), payment_method = v_method, pix_provider_id = p_provider_id, updated_by = 'MERCADO_PAGO'
     WHERE id = p_order_id;
    INSERT INTO audit_logs (shift_id, action, entity_type, entity_id, new_data)
    VALUES (v_order.shift_id, CASE WHEN v_order.status = 'CANCELLED' THEN 'PAGO_APOS_CANCELAMENTO' ELSE 'DELIVERY_PAGO_ONLINE' END,
            'delivery_orders', p_order_id::TEXT, jsonb_build_object('total', v_order.total, 'provider_id', p_provider_id));
    RETURN jsonb_build_object('released', false, 'status', v_order.status);
END;
$$;
REVOKE ALL ON FUNCTION pontox.release_online_payment(UUID, TEXT, NUMERIC, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.release_online_payment(UUID, TEXT, NUMERIC, TEXT) TO service_role;

-- 4. Devolução feita no Mercado Pago: registra e tira o aviso de "devolver" do painel --------
CREATE OR REPLACE FUNCTION pontox.register_online_refund(p_order_id UUID, p_provider_id TEXT, p_kind TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pontox, extensions
AS $$
DECLARE v_order delivery_orders;
BEGIN
    SELECT * INTO v_order FROM delivery_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    IF EXISTS (SELECT 1 FROM audit_logs WHERE action = 'PAGAMENTO_ONLINE_DEVOLVIDO' AND entity_id = p_order_id::TEXT
                  AND new_data->>'provider_id' = p_provider_id) THEN RETURN; END IF;
    INSERT INTO audit_logs (shift_id, action, entity_type, entity_id, new_data)
    VALUES (v_order.shift_id, 'PAGAMENTO_ONLINE_DEVOLVIDO', 'delivery_orders', p_order_id::TEXT,
            jsonb_build_object('total', v_order.total, 'provider_id', p_provider_id, 'kind', p_kind));
    IF v_order.status = 'CANCELLED' AND v_order.pix_provider_id = p_provider_id THEN
        UPDATE delivery_orders SET paid_at = NULL, updated_by = 'MERCADO_PAGO' WHERE id = p_order_id;
    END IF;
END;
$$;
REVOKE ALL ON FUNCTION pontox.register_online_refund(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION pontox.register_online_refund(UUID, TEXT, TEXT) TO service_role;

-- 5. Cardápio (sem login) precisa saber se o pagamento online está ligado --------------------
DO $$
DECLARE
    v_def TEXT := rtrim(trim(pg_get_viewdef('pontox.restaurant_settings_public'::regclass)), ';');
    v_options TEXT := (SELECT array_to_string(reloptions, ', ') FROM pg_class WHERE oid = 'pontox.restaurant_settings_public'::regclass);
BEGIN
    IF v_def !~ 'pix_auto_enabled' THEN
        EXECUTE 'CREATE OR REPLACE VIEW pontox.restaurant_settings_public'
            || COALESCE(' WITH (' || NULLIF(v_options, '') || ')', '')
            || ' AS ' || regexp_replace(v_def, '\s+FROM\s+pontox\.restaurant_settings', ', pix_auto_enabled FROM pontox.restaurant_settings');
    END IF;
END $$;

-- 6. Pedido não pago vence sozinho, mesmo sem ninguém com o cardápio aberto -------------------
SELECT cron.schedule('pontox-pagamento-vencido', '* * * * *', 'SELECT pontox.expire_unpaid_pix_orders()');

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT 'PAGAMENTO_ONLINE_OK' AS resultado;
