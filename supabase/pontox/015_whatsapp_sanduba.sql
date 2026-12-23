-- Sanduba do Del (só schema pontox), 23/12: endereço da função que envia os avisos do WhatsApp do Sanduba
-- e a rotina que tenta de novo a cada minuto o que ficou na fila. NÃO liga nada: os avisos só saem com
-- "whatsapp_auto_enabled" ligado no painel, e o robô começa desligado.
UPDATE pontox.restaurant_settings
   SET whatsapp_dispatch_url = 'https://byamgmjeqawznkagouwd.supabase.co/functions/v1/sanduba-whatsapp?fila=1',
       whatsapp_auto_enabled = COALESCE(whatsapp_auto_enabled, false),
       whatsapp_bot = COALESCE(whatsapp_bot, '{"mode":"OFF","test_phones":[],"store_info":"","pause_hours":2,"pause_on_human":true}'::jsonb);

-- Pedidos de teste antigos não viram mensagem quando ligar
UPDATE pontox.whatsapp_outbox SET status = 'SKIPPED', last_error = 'Antes de ligar o WhatsApp: não enviada.' WHERE status = 'PENDING';

SELECT cron.schedule('pontox-whatsapp-retry', '* * * * *', 'SELECT pontox.retry_pending_whatsapp()');
SELECT 'WHATSAPP_SANDUBA_OK' AS resultado;
