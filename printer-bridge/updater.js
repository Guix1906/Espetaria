import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GITHUB_REPO = 'Guix1906/Espetaria';
const COMMITS_API = `https://api.github.com/repos/${GITHUB_REPO}/commits?path=printer-bridge&sha=main&per_page=1`;
const RAW = (sha, file) => `https://raw.githubusercontent.com/${GITHUB_REPO}/${sha}/printer-bridge/${file}`;
const CONTENTS_API = (sha) => `https://api.github.com/repos/${GITHUB_REPO}/contents/printer-bridge/src?ref=${sha}`;
const VERSION_FILE = path.join(__dirname, 'version.json');
const SRC_DIR = path.join(__dirname, 'src');
const BACKUP_DIR = path.join(__dirname, 'src.anterior');
const HEADERS = { 'User-Agent': 'Espetaria-Printer-Updater' };
/** Sem limite de tempo, uma rede ruim ao ligar o computador segurava o início da impressão por minutos. */
const options = () => ({ headers: HEADERS, signal: AbortSignal.timeout(15000) });

/** Grava ao lado e troca no fim: energia caindo no meio não deixa o programa pela metade. */
async function writeSafe(file, text) {
  await fs.writeFile(`${file}.novo`, text, 'utf8');
  await fs.rename(`${file}.novo`, file);
}

const SELF_FILES = ['runner.js', 'updater.js'];
let selfUpdated = false;

/** O runner.js/updater.js mudou na última atualização? (o runner precisa se reabrir) */
export const supervisorChanged = () => selfUpdated;

/** Mesmo código, ignorando LF/CRLF. Exportado para teste. */
export function sameCode(a, b) {
  if (a == null || b == null) return false;
  return a.replace(/\r\n/g, '\n') === b.replace(/\r\n/g, '\n');
}

const log = (...args) => console.log(new Date().toLocaleTimeString('pt-BR'), '[updater]', ...args);

async function readVersion() {
  try {
    return JSON.parse(await fs.readFile(VERSION_FILE, 'utf8'));
  } catch {
    return {};
  }
}

async function writeVersion(data) {
  try {
    await writeSafe(VERSION_FILE, JSON.stringify({ ...data, updated_at: new Date().toISOString() }, null, 2));
  } catch (err) {
    log('Aviso: não foi possível salvar version.json:', err.message);
  }
}

async function fetchText(url) {
  const res = await fetch(url, options());
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`);
  return res.text();
}

/** Arquivos .js diretos de src/ (sem testes). Exportado para teste. */
export function pickSourceFiles(items) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item.type === 'file' && /^[\w.-]+\.js$/.test(item.name))
    .map((item) => item.name);
}

/** Dependências mudaram? (só então roda npm install). Exportado para teste. */
export function depsChanged(localPkg, remotePkg) {
  return JSON.stringify(localPkg?.dependencies || {}) !== JSON.stringify(remotePkg?.dependencies || {});
}

/**
 * Procura versão nova no GitHub. Baixa TUDO para a memória antes de gravar (queda de internet no meio
 * não deixa o programa pela metade), guarda a versão atual em src.anterior e então troca.
 * Retorna true se atualizou.
 */
export async function checkForUpdates() {
  try {
    const res = await fetch(COMMITS_API, options());
    if (!res.ok) {
      log(`Não foi possível checar atualizações no GitHub (HTTP ${res.status}).`);
      return false;
    }
    const commits = await res.json();
    const remoteSha = Array.isArray(commits) && commits[0]?.sha;
    if (!remoteSha) return false;

    const version = await readVersion();
    if (version.sha === remoteSha) return false;
    if (version.bad === remoteSha) return false; // essa versão já falhou aqui; espera a próxima

    log(`Nova versão no GitHub (${remoteSha.slice(0, 7)}). Baixando...`);
    const names = pickSourceFiles(JSON.parse(await fetchText(CONTENTS_API(remoteSha))));
    if (!names.includes('index.js') || !names.includes('worker.js')) throw new Error('lista de arquivos incompleta');

    const files = {};
    for (const name of names) files[name] = await fetchText(RAW(remoteSha, `src/${name}`));
    const remotePkgText = await fetchText(RAW(remoteSha, 'package.json'));
    const remotePkg = JSON.parse(remotePkgText);
    const localPkg = JSON.parse(await fs.readFile(path.join(__dirname, 'package.json'), 'utf8').catch(() => '{}'));

    // O próprio supervisor (runner.js/updater.js) também se atualiza
    const selfFiles = {};
    for (const name of SELF_FILES) {
      const code = await fetchText(RAW(remoteSha, name)).catch(() => null);
      const local = await fs.readFile(path.join(__dirname, name), 'utf8').catch(() => null);
      if (code && sameCode(code, local) === false) selfFiles[name] = code;
    }

    // Tudo baixado: guarda a versão atual e grava a nova
    await fs.rm(BACKUP_DIR, { recursive: true, force: true });
    await fs.cp(SRC_DIR, BACKUP_DIR, { recursive: true });
    for (const [name, code] of Object.entries(files)) await writeSafe(path.join(SRC_DIR, name), code);
    for (const [name, code] of Object.entries(selfFiles)) {
      await fs.copyFile(path.join(__dirname, name), path.join(__dirname, `${name}.anterior`)).catch(() => {});
      await writeSafe(path.join(__dirname, name), code);
      log(`Supervisor atualizado: ${name}`);
    }
    selfUpdated = Object.keys(selfFiles).length > 0;

    if (depsChanged(localPkg, remotePkg)) {
      await fs.writeFile(path.join(__dirname, 'package.json'), remotePkgText, 'utf8');
      log('Dependências mudaram: instalando (npm install)...');
      execSync('npm install --omit=dev', { cwd: __dirname, stdio: 'inherit' });
    }

    await writeVersion({ sha: remoteSha, previous: version.sha || null, bad: version.bad || null });
    log(`✔ Atualizado para ${remoteSha.slice(0, 7)} (${names.length} arquivos).`);
    return true;
  } catch (err) {
    log('Atualização não aplicada (sem internet ou erro):', err.message);
    return false;
  }
}

/** A versão nova não abriu: volta os arquivos de src.anterior e marca a versão como ruim. */
export async function rollback() {
  try {
    await fs.access(BACKUP_DIR);
  } catch {
    log('Sem cópia anterior para voltar.');
    return false;
  }
  const version = await readVersion();
  await fs.cp(BACKUP_DIR, SRC_DIR, { recursive: true, force: true });
  await writeVersion({ sha: version.previous || null, bad: version.sha || null });
  log(`↩ Versão ${String(version.sha).slice(0, 7)} falhou ao abrir. Voltei para a anterior.`);
  return true;
}
