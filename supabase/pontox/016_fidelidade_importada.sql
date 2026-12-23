-- Sanduba do Del (só schema pontox), 23/12: progresso da fidelidade trazido do Anota AI.
-- done = pedidos já feitos no cartão de 20 (ponto de partida; os pedidos novos somam em cima)
-- rewards = prêmios já ganhos lá e ainda não usados. Uso: loyalty_redemptions com cycle_no = 0.
-- Os dados (telefones) NÃO ficam no repositório, que é público: foram gravados direto no banco.
BEGIN;
CREATE TABLE IF NOT EXISTS pontox.loyalty_start (
    phone       TEXT PRIMARY KEY CHECK (phone ~ '^\d{10,11}$'),
    name        TEXT,
    done        INT NOT NULL DEFAULT 0 CHECK (done BETWEEN 0 AND 19),
    rewards     INT NOT NULL DEFAULT 0 CHECK (rewards >= 0),
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE pontox.loyalty_start ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Staff read loyalty start" ON pontox.loyalty_start;
CREATE POLICY "Staff read loyalty start" ON pontox.loyalty_start FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) = ANY (ARRAY['MASTER', 'GERENTE', 'CAIXA']::pontox.app_role[]));
REVOKE ALL ON pontox.loyalty_start FROM anon, authenticated;
GRANT SELECT ON pontox.loyalty_start TO authenticated;

-- Cardápio: o cartão do cliente começa do progresso importado
DO $mig$
DECLARE v_def TEXT := pg_get_functiondef('pontox.get_loyalty_card(text)'::regprocedure); v_anchor TEXT := '''config'', v_cfg,';
BEGIN
    IF v_def NOT LIKE '%loyalty_start%' THEN
        IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN RAISE EXCEPTION 'get_loyalty_card mudou'; END IF;
        EXECUTE replace(v_def, v_anchor, v_anchor || chr(10) ||
            '        ''start'', (SELECT jsonb_build_object(''done'', s.done, ''rewards'', s.rewards) FROM loyalty_start s WHERE s.phone = v_phone),');
    END IF;
END $mig$;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT 'FIDELIDADE_IMPORTADA_OK' AS resultado;
