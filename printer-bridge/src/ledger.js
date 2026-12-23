import fs from 'node:fs';

const KEEP_MS = 3 * 24 * 3600 * 1000;

/**
 * Caderno dos cupons já impressos NESTE computador, gravado no disco na hora em que o cupom sai.
 * Se a internet ou a energia cair entre imprimir e avisar o banco, o banco devolve o mesmo cupom depois:
 * com o caderno, o programa só dá a baixa, em vez de imprimir de novo.
 * `since` = quando o caderno começou: cupom mais novo que isso e fora dele nunca saiu por aqui.
 */
export function createLedger(file = null, now = () => Date.now()) {
  let since = now();
  const printed = new Map();
  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Number.isFinite(saved.since)) since = saved.since;
      for (const [id, at] of Object.entries(saved.printed || {})) if (now() - at < KEEP_MS) printed.set(id, at);
    } catch { /* primeira vez, ou arquivo estragado pela queda de energia: começa outro */ }
  }

  const save = () => {
    if (!file) return;
    try {
      // Grava ao lado, força ir para o disco e só então troca: energia caindo no meio não estraga o arquivo bom
      const temp = `${file}.novo`;
      const fd = fs.openSync(temp, 'w');
      try { fs.writeSync(fd, JSON.stringify({ since, printed: Object.fromEntries(printed) })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temp, file);
    } catch (err) {
      console.warn('[bridge] Não consegui gravar o caderno de cupons:', err.message);
    }
  };
  save();

  return {
    has: (id) => printed.has(id),
    /** O cupom nasceu depois do caderno e não está nele: com certeza não foi impresso aqui. */
    neverPrinted: (job) => !printed.has(job.id) && Date.parse(job.created_at) > since,
    add(id) {
      printed.set(id, now());
      for (const [key, at] of printed) if (now() - at >= KEEP_MS) printed.delete(key);
      save();
    },
  };
}
