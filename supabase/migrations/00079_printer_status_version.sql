-- 00079 (14/12): o programa de impressão da loja informa a versão (commit do GitHub) no sinal de vida.
ALTER TABLE printer_status ADD COLUMN IF NOT EXISTS bridge_version TEXT;
ALTER TABLE printer_status ADD COLUMN IF NOT EXISTS bridge_version_at TIMESTAMPTZ;
