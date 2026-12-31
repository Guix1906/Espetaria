import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Importado inteiro de propósito: se só um dos dois arquivos chegar numa atualização, o programa abre do mesmo jeito
import * as updater from './updater.js';

const { checkForUpdates, rollback, supervisorChanged } = updater;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHECK_INTERVAL_MS = 3 * 60 * 1000; // procura versão nova a cada 3 minutos
const FAST_CHECK_MS = 10 * 1000; // busca rápida, só nas lojas de FAST_CHANNELS
const HEALTHY_AFTER_MS = 90 * 1000; // versão nova que cai antes disso volta para a anterior
const SHUTDOWN_GRACE_MS = 90 * 1000; // espera o cupom em impressão terminar

const log = (...args) => console.log(new Date().toLocaleTimeString('pt-BR'), '[runner]', ...args);

let child = null;
let startedAt = 0;
let freshUpdate = false; // o processo atual é de uma versão recém-baixada
let updating = false;
let seenHead = null; // último envio visto pela busca rápida
let fastBusy = false;
let fastPausedUntil = 0;
let relaunch = false; // runner.js/updater.js mudou: abre um supervisor novo e este sai

/** Abre o supervisor novo (mesma janela/log) e encerra este. */
function relaunchSupervisor() {
  log('Supervisor atualizado. Abrindo a versão nova...');
  spawn(process.execPath, [path.join(__dirname, 'runner.js')], { cwd: __dirname, stdio: 'inherit', detached: true, windowsHide: true }).unref();
  setTimeout(() => process.exit(0), 500);
}

function startWorker() {
  log('Iniciando printer-bridge...');
  startedAt = Date.now();
  child = spawn(process.execPath, [path.join(__dirname, 'src', 'index.js')], {
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    cwd: __dirname,
    // Depois de se atualizar, o supervisor fica sem janela e o Windows abria uma janela preta para o programa,
    // que voltava sempre que alguém fechava (23/12)
    windowsHide: true,
  });
  const me = child;
  setTimeout(() => { if (child === me) freshUpdate = false; }, HEALTHY_AFTER_MS);

  child.on('exit', async (code, signal) => {
    if (child !== me) return;
    child = null;
    log(`Processo finalizado (código: ${code}, sinal: ${signal}).`);
    if (relaunch) { relaunchSupervisor(); return; }
    if (freshUpdate && code !== 0 && Date.now() - startedAt < HEALTHY_AFTER_MS) {
      freshUpdate = false;
      await rollback();
    }
    log('Reiniciando em 5 segundos...');
    setTimeout(startWorker, 5000);
  });
  child.on('error', (err) => log('Erro ao iniciar processo:', err.message));
}

/** Pede ao programa para terminar o cupom em andamento e sair; à força só se demorar demais. */
function restartGracefully() {
  if (!child) return;
  const me = child;
  try {
    me.send('shutdown');
  } catch {
    me.kill();
  }
  setTimeout(() => { if (child === me) me.kill(); }, SHUTDOWN_GRACE_MS);
}

async function periodicCheck(head = null) {
  if (updating) return;
  updating = true;
  try {
    if (await checkForUpdates(head)) {
      log('Versão nova aplicada. Reiniciando o programa de impressão...');
      freshUpdate = true;
      relaunch = supervisorChanged();
      restartGracefully();
    }
  } finally {
    updating = false;
  }
}

/** Só olha se chegou envio novo; baixar continua com a busca normal. Falhou (internet, bloqueio)? Descansa 3 minutos. */
async function fastCheck() {
  if (fastBusy || updating || Date.now() < fastPausedUntil) return;
  fastBusy = true;
  try {
    const head = await updater.fastHead?.();
    if (!head || head === seenHead) return;
    const first = seenHead === null;
    seenHead = head;
    if (!first) await periodicCheck(head);
  } catch {
    fastPausedUntil = Date.now() + CHECK_INTERVAL_MS;
  } finally {
    fastBusy = false;
  }
}

async function main() {
  log('====================================================');
  log('Supervisor do Printer Bridge (atualização automática)');
  log('====================================================');
  if (await checkForUpdates()) {
    freshUpdate = true;
    if (supervisorChanged()) { relaunchSupervisor(); return; }
  }
  startWorker();
  setInterval(() => periodicCheck(), CHECK_INTERVAL_MS);
  setInterval(fastCheck, FAST_CHECK_MS);

  const quit = () => {
    if (child) { child.removeAllListeners('exit'); child.kill(); }
    process.exit(0);
  };
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
}

main().catch((err) => {
  console.error('[runner] Erro fatal:', err);
  process.exit(1);
});
