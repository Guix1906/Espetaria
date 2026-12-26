-- Sanduba do Del (só schema pontox), 26/12: acertos da vistoria.
-- 1) Versão do programa de impressão no banco (igual à 00079 da Sabor da Carne).
-- 2) Sinal da impressora: só a impressora do Sanduba grava e só a equipe lê (antes qualquer login gravava).
-- 3) requeue_print_job e wake_whatsapp_dispatch: só por dentro das funções do sistema, que rodam como dono
--    (a impressora usa printer_requeue_print_job, que confere quem chama).
BEGIN;
ALTER TABLE pontox.printer_status ADD COLUMN IF NOT EXISTS bridge_version TEXT;
ALTER TABLE pontox.printer_status ADD COLUMN IF NOT EXISTS bridge_version_at TIMESTAMPTZ;

DROP POLICY IF EXISTS printer_status_write ON pontox.printer_status;
CREATE POLICY printer_status_write ON pontox.printer_status
    FOR ALL TO authenticated USING (pontox.is_printer()) WITH CHECK (pontox.is_printer());
DROP POLICY IF EXISTS printer_status_read ON pontox.printer_status;
CREATE POLICY printer_status_read ON pontox.printer_status
    FOR SELECT TO authenticated USING (pontox.is_printer() OR pontox.current_user_role() IS NOT NULL);
REVOKE ALL ON pontox.printer_status FROM anon;

REVOKE EXECUTE ON FUNCTION pontox.requeue_print_job(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION pontox.wake_whatsapp_dispatch() FROM PUBLIC, anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
SELECT 'IMPRESSORA_021_OK' AS resultado;
