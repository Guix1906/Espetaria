-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): PROGRAMA DE FIDELIDADE
--  * O cliente é o número de WhatsApp do pedido (sem cadastro).
--  * Compras e cashback são calculados a partir dos pedidos (delivery/retirada) entregues ou pagos;
--    a conta fica no app (src/features/loyalty/loyalty.ts, testada).
--  * Esta migração guarda só: as regras (restaurant_settings.loyalty) e os usos de prêmio/cashback.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente: pode rodar mais de uma vez.
-- ============================================================================
BEGIN;

-- 1. Regras (o dono muda na tela Fidelidade) -------------------------------------------------
ALTER TABLE pontox.restaurant_settings ADD COLUMN IF NOT EXISTS loyalty JSONB NOT NULL DEFAULT jsonb_build_object(
    'enabled', false,
    'cashback_pct', 1,
    'cashback_days', 60,
    'cashback_min_use', 5,
    'min_order', 0,
    'count_pickup', true,
    'double_weekdays', jsonb_build_array(3, 4),           -- 0=domingo … 3=quarta, 4=quinta
    'cycle', 20,
    'rewards', jsonb_build_array(
        jsonb_build_object('at', 5,  'label', 'Batata grátis'),
        jsonb_build_object('at', 10, 'label', '30% de desconto em um lanche'),
        jsonb_build_object('at', 20, 'label', '50% de desconto em um lanche')),
    'reward_products', '[]'::jsonb);

-- 2. Usos de prêmio e cashback --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pontox.loyalty_redemptions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone       TEXT NOT NULL,                 -- só dígitos, sem 55
    kind        TEXT NOT NULL CHECK (kind IN ('REWARD', 'CASHBACK')),
    reward_at   INT,                           -- REWARD: a meta (5, 10, 20)
    cycle_no    INT,                           -- REWARD: em qual volta do cartão (1, 2, ...)
    amount      NUMERIC(10,2) NOT NULL DEFAULT 0, -- CASHBACK: valor usado
    order_ref   TEXT,
    notes       TEXT,
    created_by  UUID DEFAULT auth.uid(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    voided_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS loyalty_redemptions_phone_idx ON pontox.loyalty_redemptions (phone);
CREATE UNIQUE INDEX IF NOT EXISTS loyalty_redemptions_reward_once
    ON pontox.loyalty_redemptions (phone, cycle_no, reward_at) WHERE kind = 'REWARD' AND voided_at IS NULL;

ALTER TABLE pontox.loyalty_redemptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Staff read loyalty" ON pontox.loyalty_redemptions;
CREATE POLICY "Staff read loyalty" ON pontox.loyalty_redemptions FOR SELECT USING (pontox.current_user_role() IS NOT NULL);
GRANT SELECT ON pontox.loyalty_redemptions TO authenticated;

-- 3. Equipe registra / desfaz o uso ---------------------------------------------------------
CREATE OR REPLACE FUNCTION pontox.register_loyalty_use(p_phone TEXT, p_kind TEXT, p_reward_at INT, p_cycle_no INT, p_amount NUMERIC, p_order_ref TEXT, p_notes TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
DECLARE v_phone TEXT := regexp_replace(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', ''); v_id UUID;
BEGIN
    PERFORM require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA']::app_role[]);
    IF length(v_phone) < 10 THEN RAISE EXCEPTION 'WhatsApp inválido.'; END IF;
    IF p_kind = 'REWARD' AND (p_reward_at IS NULL OR p_cycle_no IS NULL) THEN RAISE EXCEPTION 'Prêmio sem meta.'; END IF;
    IF p_kind = 'CASHBACK' AND COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'Valor do cashback inválido.'; END IF;
    IF p_kind NOT IN ('REWARD', 'CASHBACK') THEN RAISE EXCEPTION 'Tipo inválido.'; END IF;
    INSERT INTO loyalty_redemptions (phone, kind, reward_at, cycle_no, amount, order_ref, notes)
    VALUES (v_phone, p_kind, CASE WHEN p_kind = 'REWARD' THEN p_reward_at END, CASE WHEN p_kind = 'REWARD' THEN p_cycle_no END,
            CASE WHEN p_kind = 'CASHBACK' THEN round(p_amount, 2) ELSE 0 END, NULLIF(trim(p_order_ref), ''), NULLIF(trim(p_notes), ''))
    RETURNING id INTO v_id;
    INSERT INTO audit_logs (action, entity_type, entity_id, new_data)
    VALUES ('FIDELIDADE_USO', 'loyalty_redemptions', v_id::TEXT,
            jsonb_build_object('kind', p_kind, 'reward_at', p_reward_at, 'amount', p_amount, 'order_ref', p_order_ref));
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Esse prêmio já foi usado.';
END $$;
REVOKE ALL ON FUNCTION pontox.register_loyalty_use(TEXT, TEXT, INT, INT, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.register_loyalty_use(TEXT, TEXT, INT, INT, NUMERIC, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION pontox.void_loyalty_use(p_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
BEGIN
    PERFORM require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    UPDATE loyalty_redemptions SET voided_at = NOW() WHERE id = p_id AND voided_at IS NULL;
    IF FOUND THEN
        INSERT INTO audit_logs (action, entity_type, entity_id) VALUES ('FIDELIDADE_USO_DESFEITO', 'loyalty_redemptions', p_id::TEXT);
    END IF;
END $$;
REVOKE ALL ON FUNCTION pontox.void_loyalty_use(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.void_loyalty_use(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION pontox.save_loyalty_settings(p_loyalty JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
BEGIN
    PERFORM require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    IF jsonb_typeof(p_loyalty) <> 'object' THEN RAISE EXCEPTION 'Regras inválidas.'; END IF;
    UPDATE restaurant_settings SET loyalty = p_loyalty;
    RETURN true;
END $$;
REVOKE ALL ON FUNCTION pontox.save_loyalty_settings(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.save_loyalty_settings(JSONB) TO authenticated;

-- 4. Cardápio (sem login): o cliente vê o próprio cartão pelo WhatsApp --------------------------
--    Devolve só datas e valores dos pedidos válidos e os usos (nada de nome ou endereço).
CREATE OR REPLACE FUNCTION pontox.get_loyalty_card(p_phone TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pontox, extensions AS $$
DECLARE
    v_phone TEXT := regexp_replace(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), '^55(?=\d{10,11}$)', '');
    v_cfg JSONB := (SELECT loyalty FROM restaurant_settings LIMIT 1);
BEGIN
    IF v_cfg IS NULL OR NOT COALESCE((v_cfg->>'enabled')::BOOLEAN, false) OR length(v_phone) < 10 THEN
        RETURN jsonb_build_object('enabled', COALESCE((v_cfg->>'enabled')::BOOLEAN, false));
    END IF;
    RETURN jsonb_build_object(
        'enabled', true,
        'config', v_cfg,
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
REVOKE ALL ON FUNCTION pontox.get_loyalty_card(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pontox.get_loyalty_card(TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT 'FIDELIDADE_OK' AS resultado;
