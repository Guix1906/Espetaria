-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): NOTAS FISCAIS (NFC-e) PELA NOTAAS
--  * fiscal_config: códigos de imposto e modo (teste/valendo). Sem senha, certificado ou chave:
--    o certificado fica na Notaas e a chave nos segredos do Supabase.
--  * fiscal_notes: uma linha por tentativa de nota. Só a Edge Function `nota-fiscal` grava.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente: pode rodar mais de uma vez.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS pontox.fiscal_config (
    id          BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),   -- uma linha só
    config      JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by  UUID
);

CREATE TABLE IF NOT EXISTS pontox.fiscal_notes (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),   -- também é a Idempotency-Key na Notaas
    sale_key            TEXT NOT NULL CHECK (sale_key ~ '^(SALAO|DELIVERY):[0-9a-f-]{36}$'),
    status              TEXT NOT NULL DEFAULT 'sending'
                        CHECK (status IN ('sending', 'queued', 'processing', 'issued', 'error', 'cancelled')),
    environment         INT CHECK (environment IN (1, 2)),            -- 1 = valendo, 2 = teste
    total               NUMERIC(10,2) NOT NULL,
    payload             JSONB NOT NULL,
    invoice_id          TEXT,
    number              INT,
    series              INT,
    access_key          TEXT,
    error               TEXT,
    issued_at           TIMESTAMPTZ,
    cancel_requested_at TIMESTAMPTZ,
    cancelled_at        TIMESTAMPTZ,
    created_by          UUID,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS fiscal_notes_created_idx ON pontox.fiscal_notes (created_at);
-- Uma venda nunca tem duas notas valendo, nem com dois caixas clicando juntos.
-- Nota de teste já emitida não impede a verdadeira.
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_notes_one_per_sale ON pontox.fiscal_notes (sale_key)
    WHERE status IN ('sending', 'queued', 'processing') OR (status = 'issued' AND environment IS DISTINCT FROM 2);

ALTER TABLE pontox.fiscal_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE pontox.fiscal_notes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Staff read fiscal config" ON pontox.fiscal_config;
CREATE POLICY "Staff read fiscal config" ON pontox.fiscal_config FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) = ANY (ARRAY['MASTER', 'GERENTE', 'CAIXA']::pontox.app_role[]));
DROP POLICY IF EXISTS "Staff read fiscal notes" ON pontox.fiscal_notes;
CREATE POLICY "Staff read fiscal notes" ON pontox.fiscal_notes FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) = ANY (ARRAY['MASTER', 'GERENTE', 'CAIXA']::pontox.app_role[]));

REVOKE ALL ON pontox.fiscal_config, pontox.fiscal_notes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON pontox.fiscal_config, pontox.fiscal_notes TO authenticated;
GRANT ALL ON pontox.fiscal_config, pontox.fiscal_notes TO service_role;

-- Só o proprietário muda códigos de imposto e liga a emissão valendo
CREATE OR REPLACE FUNCTION pontox.save_fiscal_config(p_config JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $$
BEGIN
    PERFORM require_role(ARRAY['MASTER']::app_role[]);
    IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Configuração fiscal inválida.'; END IF;
    IF p_config->>'mode' = 'PRODUCTION' AND (p_config->>'taxReviewed')::BOOLEAN IS NOT TRUE THEN
        RAISE EXCEPTION 'O contador precisa conferir os códigos de imposto antes de emitir valendo.';
    END IF;
    INSERT INTO fiscal_config (id, config, updated_at, updated_by) VALUES (TRUE, p_config, NOW(), auth.uid())
    ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_at = NOW(), updated_by = auth.uid();
END $$;
REVOKE ALL ON FUNCTION pontox.save_fiscal_config(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.save_fiscal_config(JSONB) TO authenticated;

COMMIT;
