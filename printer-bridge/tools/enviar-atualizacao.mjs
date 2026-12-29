/**
 * Envia o programa de impressão para o PC de UMA loja (29/12: as duas não se misturam mais).
 *
 *   node printer-bridge/tools/enviar-atualizacao.mjs sanduba            só mostra o que mudaria
 *   node printer-bridge/tools/enviar-atualizacao.mjs sanduba --enviar   envia (o PC se atualiza em ~3 min)
 *
 * Vai o que está no último commit. Com a loja aberta é recusado; em emergência, com ok do dono, --loja-aberta.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../updater.js';

const BRIDGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(BRIDGE_DIR, '..');

export const STORES = {
  sabor: { name: 'Sabor da Carne', channel: CHANNELS.public },
  sanduba: { name: 'Sanduba do Del', channel: CHANNELS.pontox },
};

/** Das 17h às 3h a loja pode estar imprimindo. */
export const isOpenHour = (hour) => hour >= 17 || hour < 3;

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

function stop(message) {
  console.error(`\nNADA FOI ENVIADO: ${message}`);
  process.exit(1);
}

function main([storeKey, ...flags]) {
  const store = Object.hasOwn(STORES, storeKey ?? '') ? STORES[storeKey] : null;
  if (!store) stop('diga a loja: sabor ou sanduba.');
  const unknown = flags.filter((f) => !['--enviar', '--loja-aberta'].includes(f));
  if (unknown.length) stop(`opção desconhecida: ${unknown.join(' ')}`);

  if (git('status', '--porcelain', '--', 'printer-bridge')) {
    if (flags.includes('--enviar')) stop('há mudança em printer-bridge/ sem commit.');
    console.log('Atenção: há mudança em printer-bridge/ sem commit; ela não entra nesta conferência.');
  }

  const ref = `refs/heads/${store.channel}`;
  const head = git('rev-parse', 'HEAD');
  const before = git('ls-remote', 'origin', ref).split(/\s/)[0];
  console.log(`Loja: ${store.name}  (${store.channel})`);
  console.log(`No PC da loja: ${before.slice(0, 7) || 'ainda não existe'}   Este código: ${head.slice(0, 7)}`);

  if (before) {
    git('fetch', '--quiet', 'origin', ref);
    const files = git('diff', '--stat', before, head, '--', 'printer-bridge');
    if (!files) { console.log('\nO programa de impressão já está igual. Nada a enviar.'); return; }
    console.log(`\nMudanças que essa loja vai receber:\n${git('log', '--format=  %h %s', `${before}..${head}`, '--', 'printer-bridge')}\n\n${files}`);
  }

  if (!flags.includes('--enviar')) { console.log('\nSó conferência. Para enviar, repita com --enviar.'); return; }
  if (isOpenHour(new Date().getHours()) && !flags.includes('--loja-aberta')) stop('a loja pode estar aberta (17h às 3h).');
  // npx é um .cmd no Windows; comando fixo, sem texto de fora
  if (spawnSync('npx vitest run', { cwd: BRIDGE_DIR, stdio: 'inherit', shell: true }).status !== 0) stop('os testes falharam.');

  try {
    git('push', 'origin', `${head}:${ref}`);
  } catch {
    stop('o GitHub recusou (sem internet, ou a loja tem um conserto que não está neste código).');
  }
  if (git('ls-remote', 'origin', ref).split(/\s/)[0] !== head) stop('o GitHub não confirmou a versão nova.');
  console.log(`\nEnviado só para ${store.name}. Conferir em alguns minutos: printer_status.bridge_version e o próximo cupom.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
