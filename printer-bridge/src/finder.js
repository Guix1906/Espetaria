import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { execFile } from 'node:child_process';

/**
 * Acha de novo a impressora que mudou de endereço (roteador reiniciado depois de queda de energia).
 * Enquanto tudo funciona, aprende o código de fábrica (MAC) de cada impressora. Quando uma não responde,
 * procura na rede da loja a que tem AQUELE código: assim churrasqueira e cozinha nunca são trocadas.
 * Sem o código aprendido, não adivinha: só informa o que encontrou.
 */

/** MAC do IP na tabela do computador ("arp -a"). Ignora entradas vazias e de broadcast. */
export function parseArp(text, ip) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/(\d+\.\d+\.\d+\.\d+)\)?\s+(?:at\s+)?((?:[0-9a-f]{2}[-:]){5}[0-9a-f]{2})/i);
    if (!m || m[1] !== ip) continue;
    const mac = m[2].toLowerCase().replace(/-/g, ':');
    if (mac !== '00:00:00:00:00:00' && mac !== 'ff:ff:ff:ff:ff:ff') return mac;
  }
  return null;
}

const readMac = (ip) => new Promise((resolve) => {
  execFile('arp', ['-a', ip], { timeout: 4000, windowsHide: true }, (_err, stdout) => resolve(parseArp(stdout, ip)));
});

/** Endereços deste computador nas redes locais (nunca procura fora de rede particular). */
export function localIps(interfaces = os.networkInterfaces()) {
  return Object.values(interfaces).flat()
    .filter((i) => i && (i.family === 'IPv4' || i.family === 4) && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address))
    .map((i) => i.address);
}

const portOpen = (host, port, timeoutMs = 1200) => new Promise((resolve) => {
  const socket = net.connect({ host, port });
  const done = (ok) => { socket.destroy(); resolve(ok); };
  socket.setTimeout(timeoutMs, () => done(false));
  socket.once('connect', () => done(true));
  socket.once('error', () => done(false));
});

/** IPs da mesma faixa deste computador com a porta da impressora aberta. Só conecta e fecha: não imprime nada. */
async function scanNetwork(ips, port, isOpen = portOpen) {
  const hosts = [...new Set(ips.slice(0, 3).map((ip) => ip.split('.').slice(0, 3).join('.')))]
    .flatMap((prefix) => Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`))
    .filter((host) => !ips.includes(host));
  const found = [];
  let next = 0;
  await Promise.all(Array.from({ length: 50 }, async () => {
    while (next < hosts.length) {
      const host = hosts[next++];
      if (await isOpen(host, port)) found.push(host);
    }
  }));
  return found;
}

export function createFinder({ printers, file = null, log = () => {}, now = () => Date.now(), macOf = readMac, ips = localIps, scan = scanNetwork, every = 60_000 }) {
  const isTcp = (target) => printers[target]?.kind === 'tcp';
  // Endereço escrito no .env: se alguém reconfigurar, o que foi achado antes deixa de valer
  const configured = Object.fromEntries(Object.keys(printers).filter(isTcp).map((t) => [t, printers[t].host]));
  let known = {};
  if (file) { try { known = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { known = {}; } }

  const save = () => {
    if (!file) return;
    try { fs.writeFileSync(`${file}.novo`, JSON.stringify(known)); fs.renameSync(`${file}.novo`, file); } catch (err) { log('[bridge] Não gravei os códigos das impressoras:', err.message); }
  };
  /** Troca o endereço em todos os setores que usam essa mesma impressora. */
  const move = (target, host) => {
    // Pelo endereço do .env, não pelo atual: quando duas trocam de lugar, elas passam pelo mesmo endereço
    for (const key of Object.keys(printers)) {
      if (isTcp(key) && configured[key] === configured[target]) printers[key] = { ...printers[key], host, label: `${host}:${printers[key].port}` };
    }
  };

  for (const [target, k] of Object.entries(known)) {
    if (isTcp(target) && k?.ip && k.configured === configured[target] && k.ip !== printers[target].host) move(target, k.ip);
  }

  const learnedAt = {};
  let searching = null;
  let lastSearch = -Infinity;

  return {
    known: () => known,
    /** Imprimiu: guarda o código desta impressora (no máximo uma vez por hora). */
    async learn(target) {
      if (!isTcp(target) || now() - (learnedAt[target] ?? -Infinity) < 3600_000) return;
      learnedAt[target] = now();
      const ip = printers[target].host;
      const mac = await macOf(ip);
      if (!mac || printers[target].host !== ip) return;
      // O endereço agora é de OUTRA impressora conhecida (trocaram de lugar): acerta as duas em vez de aprender errado
      const owner = Object.keys(known).find((k) => k !== target && known[k].mac === mac && configured[k] !== configured[target]);
      if (owner && known[target] && known[target].mac !== mac) {
        lastSearch = -Infinity;
        await this.search(target);
        return;
      }
      if (known[target]?.mac === mac && known[target]?.ip === ip && known[target]?.configured === configured[target]) return;
      known[target] = { mac, ip, configured: configured[target] };
      save();
      log(`[bridge] Impressora ${target} reconhecida em ${ip}.`);
    },
    /** Não respondeu: procura na rede. Devolve um resumo para o painel, ou null se ainda não é hora de procurar. */
    async search(target) {
      if (!isTcp(target)) return null;
      // Houve queda: na próxima impressão confere de novo quem é quem
      for (const key of Object.keys(learnedAt)) delete learnedAt[key];
      if (searching) return searching;
      if (now() - lastSearch < every) return null;
      lastSearch = now();
      searching = (async () => {
        const mine = ips();
        if (!mine.length) return { moved: [], note: 'notebook sem rede' };
        const found = await scan(mine, printers[target].port);
        const macs = await Promise.all(found.map(async (ip) => ({ ip, mac: await macOf(ip) })));
        const moved = [];
        for (const key of ['GRILL', 'KITCHEN', 'BAR', 'CASHIER']) {
          const mac = isTcp(key) && known[key]?.mac;
          if (!mac || found.includes(printers[key].host) && macs.find((m) => m.ip === printers[key].host)?.mac === mac) continue;
          // Repetidor de Wi-Fi pode mostrar o mesmo código para as duas: aí não dá para saber qual é qual
          const twins = Object.keys(known).filter((k) => k !== key && known[k].mac === mac && configured[k] !== configured[key]);
          const matches = macs.filter((m) => m.mac === mac);
          if (twins.length || matches.length !== 1) continue;
          const from = printers[key].host;
          move(key, matches[0].ip);
          known[key] = { ...known[key], ip: matches[0].ip, configured: configured[key] };
          save();
          moved.push(key);
          log(`[bridge] ✔ Impressora ${key} mudou de ${from} para ${matches[0].ip}: endereço acertado sozinho.`);
        }
        return { moved, note: `notebook em ${mine.join(' e ')}; impressoras na rede: ${found.join(', ') || 'nenhuma'}` };
      })().finally(() => { searching = null; });
      return searching;
    },
  };
}
