-- Sanduba do Del (só schema pontox), 01/01/2027: segundo número de WhatsApp, com o mesmo robô e os mesmos textos.
-- PARTE 1: pode rodar com tudo no ar. Cada conversa, mensagem e aviso passa a dizer por qual número passou
-- (line 1 = número principal, 2 = segundo número). O que já existe é todo do principal.
-- A PARTE 2 (057) troca as chaves e só roda depois da função sanduba-whatsapp nova publicada.

ALTER TABLE pontox.whatsapp_conversations ADD COLUMN IF NOT EXISTS line SMALLINT NOT NULL DEFAULT 1 CHECK (line IN (1, 2));
ALTER TABLE pontox.whatsapp_bot_messages  ADD COLUMN IF NOT EXISTS line SMALLINT NOT NULL DEFAULT 1 CHECK (line IN (1, 2));
-- No aviso do pedido: por qual número saiu (vazio = ainda não saiu)
ALTER TABLE pontox.whatsapp_outbox        ADD COLUMN IF NOT EXISTS line SMALLINT CHECK (line IN (1, 2));

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_conversations_line_phone_key ON pontox.whatsapp_conversations (line, phone);
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_bot_messages_line_provider_key ON pontox.whatsapp_bot_messages (line, provider_message_id);

-- Os números ligados, gravados só pela função do WhatsApp. in_use = já foi lido o QR Code e ninguém desconectou de propósito.
CREATE TABLE IF NOT EXISTS pontox.whatsapp_lines (
    line SMALLINT PRIMARY KEY CHECK (line IN (1, 2)),
    number TEXT,
    profile_name TEXT,
    in_use BOOLEAN NOT NULL DEFAULT false,
    note TEXT, -- por que o último QR Code foi recusado (mesmo celular do principal ou da outra loja)
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO pontox.whatsapp_lines (line, in_use) VALUES (1, true), (2, false) ON CONFLICT (line) DO NOTHING;
ALTER TABLE pontox.whatsapp_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pontox.whatsapp_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON pontox.whatsapp_lines TO authenticated;
GRANT ALL ON pontox.whatsapp_lines TO service_role;
DROP POLICY IF EXISTS "Managers read whatsapp lines" ON pontox.whatsapp_lines;
CREATE POLICY "Managers read whatsapp lines" ON pontox.whatsapp_lines FOR SELECT TO authenticated
    USING (pontox.current_user_role() = ANY (ARRAY['MASTER'::pontox.app_role, 'GERENTE'::pontox.app_role]));

-- "Devolver ao robô" vale só para a conversa daquele número. O site antigo chama sem p_line: vale o principal.
DROP FUNCTION IF EXISTS pontox.resume_whatsapp_bot(TEXT);
CREATE OR REPLACE FUNCTION pontox.resume_whatsapp_bot(p_phone TEXT, p_line SMALLINT DEFAULT 1)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
BEGIN
    UPDATE whatsapp_conversations SET bot_paused_until = NULL, pause_reason = NULL
     WHERE phone = p_phone AND line = p_line;
END;
$function$;
REVOKE ALL ON FUNCTION pontox.resume_whatsapp_bot(TEXT, SMALLINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.resume_whatsapp_bot(TEXT, SMALLINT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
SELECT 'SEGUNDO_NUMERO_PARTE_1_OK' AS resultado;
