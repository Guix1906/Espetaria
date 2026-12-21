-- ============================================================================
-- SANDUBA DO DEL (área "pontox"): BASE DE CLIENTES DO SISTEMA ANTIGO
--  * Uma linha por cliente importado; quem compra no sistema novo é somado pelo WhatsApp no app
--    (src/features/customers/customers.ts, testado).
--  * legacy_* = números do sistema antigo na data da importação. Pontos e cashback NÃO vieram.
--  * Os dados dos clientes nunca vão para o GitHub (repositório público): só o banco guarda.
-- NÃO mexe na Sabor da Carne (schema public). Idempotente: pode rodar mais de uma vez.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS pontox.customers (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    phone                TEXT UNIQUE,            -- só dígitos, sem 55; vazio = veio sem telefone
    name                 TEXT NOT NULL DEFAULT '',
    whatsapp             TEXT,
    legacy_orders        INT NOT NULL DEFAULT 0 CHECK (legacy_orders >= 0),
    legacy_last_order_on DATE,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE pontox.customers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Managers read customers" ON pontox.customers;
CREATE POLICY "Managers read customers" ON pontox.customers FOR SELECT TO authenticated
    USING ((SELECT pontox.current_user_role()) IN ('MASTER', 'GERENTE', 'CAIXA'));
REVOKE ALL ON pontox.customers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON pontox.customers TO authenticated;
GRANT ALL ON pontox.customers TO service_role;   -- importação

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT 'CLIENTES_OK' AS resultado;
