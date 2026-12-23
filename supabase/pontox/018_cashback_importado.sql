-- Sanduba do Del (só schema pontox), 23/12: cashback trazido do relatório do Anota AI (90 dias, 24/09 a 23/12).
-- earned/redeemed/orders/redeemed_orders = histórico de lá, só para a tela Cashback.
-- balance = saldo que o cliente tinha: entra como crédito na data da importação e vence no prazo normal.
-- Os dados (telefones) NÃO ficam no repositório, que é público: foram gravados direto no banco.
BEGIN;
CREATE TABLE IF NOT EXISTS pontox.cashback_start (
    phone           TEXT PRIMARY KEY CHECK (phone ~ '^\d{10,11}$'),
    name            TEXT,
    earned          NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (earned >= 0),
    redeemed        NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (redeemed >= 0),
    balance         NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
    orders          INT NOT NULL DEFAULT 0 CHECK (orders >= 0),
    redeemed_orders INT NOT NULL DEFAULT 0 CHECK (redeemed_orders >= 0),
    imported_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE pontox.cashback_start ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Staff read cashback start" ON pontox.cashback_start;
CREATE POLICY "Staff read cashback start" ON pontox.cashback_start FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) = ANY (ARRAY['MASTER', 'GERENTE', 'CAIXA']::pontox.app_role[]));
REVOKE ALL ON pontox.cashback_start FROM anon, authenticated;
GRANT SELECT ON pontox.cashback_start TO authenticated;

-- Saldo do cliente passa a incluir o que ele trouxe (igual a cashbackLedger em loyalty.ts)
DO $mig$
DECLARE v_def TEXT := pg_get_functiondef('pontox.cashback_state(text)'::regprocedure);
        v_anchor TEXT := 'SELECT created_at, -amount FROM loyalty_redemptions';
BEGIN
    IF v_def NOT LIKE '%cashback_start%' THEN
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'cashback_state mudou'; END IF;
        EXECUTE replace(v_def, v_anchor,
            'SELECT imported_at, balance FROM cashback_start WHERE phone = v_phone AND balance > 0' || chr(10) ||
            '        UNION ALL' || chr(10) || '        ' || v_anchor);
    END IF;
END $mig$;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT 'CASHBACK_IMPORTADO_OK' AS resultado;
