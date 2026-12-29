-- Sabor da Carne (schema public), 29/12: brecha entre as lojas na impressora.
-- 1) Sinal da impressora: só o login da impressora desta loja grava (antes qualquer login do banco gravava,
--    inclusive o da equipe do Sanduba). A leitura fica como estava.
-- 2) requeue_print_job (reimprimir cupom): só por dentro de printer_requeue_print_job, que confere quem chama.
-- O PC da loja usa o login restrito (app_metadata.role = 'printer'), então a impressão não muda.
BEGIN;
DROP POLICY IF EXISTS printer_status_write ON public.printer_status;
CREATE POLICY printer_status_write ON public.printer_status
    FOR ALL TO authenticated USING (public.is_printer()) WITH CHECK (public.is_printer());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.printer_status FROM anon;
REVOKE TRUNCATE ON public.printer_status FROM authenticated;

REVOKE EXECUTE ON FUNCTION public.requeue_print_job(UUID, TEXT) FROM PUBLIC, anon, authenticated;
COMMIT;
SELECT 'IMPRESSORA_00082_OK' AS resultado;
