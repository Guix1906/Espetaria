import 'dotenv/config';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BRIDGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Converte "192.168.0.50", "192.168.0.50:9100" ou "tcp://192.168.0.50:9100"
 * em { host, port }. Retorna null se vazio.
 *
 * Impressora USB compartilhada no Windows (20/12):
 *   "usb:COZINHA"            -> impressora deste computador, compartilhada como COZINHA
 *   "\\NOTEBOOK2\COZINHA"    -> impressora compartilhada em outro computador da rede
 * vira { kind: 'share', host, name, path, label }.
 */
export function parsePrinterAddress(value) {
  if (!value || !value.trim()) return null;
  const text = value.trim();
  const local = text.match(/^(?:usb|compartilhada|share):\s*(.*)$/i);
  const unc = text.match(/^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+?)[\\/]*$/);
  if (local || unc) {
    const host = unc ? unc[1] : 'localhost';
    const name = (unc ? unc[2] : local[1]).trim();
    if (!name || /["*?<>|]/.test(name)) throw new Error(`Nome de impressora compartilhada inválido: "${value}"`);
    const path = `\\\\${host}\\${name}`;
    return { kind: 'share', host, name, path, label: path };
  }
  const clean = text.replace(/^tcp:\/\//i, '');
  const [host, portText] = clean.split(':');
  const port = portText ? parseInt(portText, 10) : 9100;
  if (!host || Number.isNaN(port)) throw new Error(`Endereço de impressora inválido: "${value}"`);
  return { kind: 'tcp', host, port, label: `${host}:${port}` };
}

/** Lê a logo do cupom; caminho relativo é a partir da pasta do programa. Sem arquivo: sem logo. */
export function loadLogo(file) {
  if (!file || !file.trim()) return null;
  const full = path.isAbsolute(file) ? file : path.join(BRIDGE_DIR, file.trim());
  try { return fs.readFileSync(full); } catch { console.warn(`[config] Logo do cupom não encontrada: ${full}`); return null; }
}

export function loadConfig(env = process.env) {
  const mode = (env.PRINT_MODE || 'simulate').toLowerCase();
  if (!['simulate', 'live'].includes(mode)) {
    throw new Error('PRINT_MODE deve ser "simulate" (grava arquivos) ou "live" (imprime de verdade).');
  }

  const printers = {
    GRILL: parsePrinterAddress(env.PRINTER_GRILL),
    KITCHEN: parsePrinterAddress(env.PRINTER_KITCHEN),
    BAR: parsePrinterAddress(env.PRINTER_BAR),
    CASHIER: parsePrinterAddress(env.PRINTER_CASHIER),
  };

  // Loja: "public" = Sabor da Carne (padrão), "pontox" = Sanduba do Del
  const dbSchema = (env.DB_SCHEMA || 'public').trim();
  if (!/^[a-z_][a-z0-9_]*$/.test(dbSchema)) throw new Error(`DB_SCHEMA inválido: "${env.DB_SCHEMA}"`);

  return {
    mode,
    dbSchema,
    supabaseUrl: env.SUPABASE_URL || '',
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || '',
    // Acesso restrito (recomendado): chave pública + usuário que só mexe na fila de impressão
    anonKey: env.SUPABASE_ANON_KEY || '',
    printerEmail: env.PRINTER_EMAIL || '',
    printerPassword: env.PRINTER_PASSWORD || '',
    workerName: env.WORKER_NAME || `bridge-${os.hostname()}`,
    pollIntervalMs: parseInt(env.POLL_INTERVAL_MS || '4000', 10),
    printTimeoutMs: parseInt(env.PRINT_TIMEOUT_MS || '5000', 10),
    paperColumns: parseInt(env.PAPER_COLUMNS || '48', 10),
    restaurantName: env.RESTAURANT_NAME || 'ESPETARIA SABOR DA CARNE',
    // Logo no topo do cupom (arquivo de tools/make-logo.mjs), ex.: LOGO_FILE=assets/logo-sanduba.bin
    logo: loadLogo(env.LOGO_FILE),
    // Letra da própria impressora (30/12). A Roboto Mono (drawn.js) vai como imagem e não saiu no papel do Sanduba em
    // 29/12: só liga com TICKET_FONT=roboto, para teste
    drawnText: (env.TICKET_FONT || '').trim().toLowerCase() === 'roboto',
    restaurantTagline: env.RESTAURANT_TAGLINE || '',
    // Cupons já impressos aqui (ledger.js): sobrevive a queda de internet e de energia
    ledgerFile: path.join(BRIDGE_DIR, `cupons-impressos-${dbSchema}.json`),
    // Código de cada impressora (finder.js), para achá-la se o roteador mudar o endereço
    finderFile: path.join(BRIDGE_DIR, `impressoras-${dbSchema}.json`),
    outputDir: env.OUTPUT_DIR || './impressoes-simuladas',
    beepOnOrder: (env.BEEP_ON_ORDER || 'false').toLowerCase() === 'true',
    port: parseInt(env.PORT || '4021', 10),
    printers,
  };
}

/**
 * Qual impressora recebe o cupom de cada setor.
 *  GRILL   -> churrasqueira
 *  KITCHEN -> cozinha (acompanhamentos)
 *  BAR     -> bar; se não houver, churrasqueira (cozinha é só acompanhamentos)
 *  NONE    -> expedição/caixa (cupom de delivery); se não houver, churrasqueira
 */
export function resolvePrinter(config, sector) {
  const p = config.printers;
  const grill = () => (p.GRILL ? { target: 'GRILL', address: p.GRILL } : { target: 'KITCHEN', address: p.KITCHEN });
  switch (sector) {
    case 'GRILL': return { target: 'GRILL', address: p.GRILL };
    case 'KITCHEN': return { target: 'KITCHEN', address: p.KITCHEN };
    case 'BAR': return p.BAR ? { target: 'BAR', address: p.BAR } : grill();
    default: return p.CASHIER ? { target: 'CASHIER', address: p.CASHIER } : grill();
  }
}
