-- Sanduba do Del (só schema pontox), 01/01/2027: PARTE 2 do segundo número (056). Só depois da função
-- sanduba-whatsapp nova publicada: a antiga gravava pela chave que sai daqui.
-- O mesmo cliente pode falar com os dois números: cada número tem a sua conversa, sem misturar.
ALTER TABLE pontox.whatsapp_conversations DROP CONSTRAINT IF EXISTS whatsapp_conversations_pkey;
ALTER TABLE pontox.whatsapp_conversations ADD CONSTRAINT whatsapp_conversations_pkey PRIMARY KEY USING INDEX whatsapp_conversations_line_phone_key;
ALTER TABLE pontox.whatsapp_bot_messages DROP CONSTRAINT IF EXISTS whatsapp_bot_messages_provider_message_id_key;
NOTIFY pgrst, 'reload schema';
SELECT 'SEGUNDO_NUMERO_PARTE_2_OK' AS resultado;
