import fs from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GITHUB_REPO = 'Guix1906/Espetaria';
/**
 * Cada loja recebe só a atualização dela (29/12): um ramo do GitHub para cada uma, escolhido pelo DB_SCHEMA do .env.
 * Enviar código ao `main` não mexe em nenhum PC; quem envia é tools/enviar-atualizacao.mjs.
 */
export const CHANNELS = { public: 'impressora-sabor-da-carne', pontox: 'impressora-sanduba-do-del' };
/** Lojas que procuram novidade a cada 10 segundos (pedido do dono, 30/12: só o Sanduba). */
export const FAST_CHANNELS = [CHANNELS.pontox];
/** Lista de ramos usada pelo próprio git: sempre atual e fora do limite de 60 consultas por hora da API. */
const REFS = `https://github.com/${GITHUB_REPO}.git/info/refs?service=git-upload-pack`;
const COMMITS_API = (channel) => `https://api.github.com/repos/${GITHUB_REPO}/commits?path=printer-bridge&sha=${channel}&per_page=1`;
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

/**
 * Ramo da loja deste PC, com a mesma regra do config.js (sem DB_SCHEMA = Sabor da Carne).
 * Sem .env ou com loja desconhecida: null, e o programa não se atualiza (nunca chuta a loja).
 * Lê o .env à mão para o supervisor não depender de node_modules. Exportado para teste.
 */
export function channelFor(envText, fromSystem = process.env.DB_SCHEMA) {
  let schema = fromSystem;
  if (schema === undefined) {
    if (envText == null) return null;
    schema = '';
    for (const line of envText.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
      const found = line.match(/^\s*(?:export\s+)?DB_SCHEMA\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#]*))/);
      if (found) schema = found[1] ?? found[2] ?? found[3];
    }
  }
  const store = schema.trim() || 'public';
  return Object.hasOwn(CHANNELS, store) ? CHANNELS[store] : null;
}

const readChannel = async () => channelFor(await fs.readFile(path.join(__dirname, '.env'), 'utf8').catch(() => null));

/** Envio mais recente do ramo na lista do git. Exportado para teste. */
export const headIn = (refs, channel) => refs.match(new RegExp(`([0-9a-f]{40}) refs/heads/${channel}(?=\\n|$)`))?.[1] ?? null;

/** Consulta leve da busca rápida: devolve o envio mais recente, ou null se a loja não usa a busca rápida. Falha = erro. */
export async function fastHead() {
  const channel = await readChannel();
  if (!FAST_CHANNELS.includes(channel)) return null;
  const head = headIn(await fetchText(REFS), channel);
  if (!head) throw new Error('ramo da loja não encontrado');
  return head;
}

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
 * Retorna true se atualizou. `head` (busca rápida) = envio que acabou de chegar: perguntar por ele evita a resposta
 * guardada do GitHub, que atrasava alguns minutos.
 */
export async function checkForUpdates(head = null) {
  try {
    const channel = await readChannel();
    if (!channel) {
      log('Loja não identificada no .env (DB_SCHEMA). Sem atualização; a impressão continua com a versão atual.');
      return false;
    }
    const res = await fetch(COMMITS_API(head || channel), options());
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

    log(`Nova versão em ${channel} (${remoteSha.slice(0, 7)}). Baixando...`);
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
