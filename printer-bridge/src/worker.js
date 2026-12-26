import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { resolvePrinter } from './config.js';
import { buildTicket, hasDrink } from './tickets.js';
import { sendRaw, writeSimulated, probe } from './transport.js';
import { createLedger } from './ledger.js';
import { createFinder } from './finder.js';

const log = (...args) => console.log(new Date().toLocaleTimeString('pt-BR'), ...args);

/** fetch que desiste depois de `ms` (a internet cair no meio de uma consulta não trava o programa). */
export function fetchWithTimeout(ms, baseFetch = globalThis.fetch) {
  return (input, init = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Sem resposta do servidor em ${ms / 1000}s (internet?)`)), ms);
    if (init.signal) {
      if (init.signal.aborted) controller.abort(init.signal.reason);
      else init.signal.addEventListener('abort', () => controller.abort(init.signal.reason), { once: true });
    }
    return baseFetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
  };
}

/** Erro de login vencido/recusado (o banco responde 401 / "JWT expired"). */
export function isAuthError(err) {
  return /permission denied|42501|jwt|401|token|unauthori[sz]ed|PGRST30[0-9]/i.test(String(err?.message || err?.code || err || ''));
}

/**
 * Desistir do cupom? Só se ele já tem mais de 3 horas. Antes era pelo número de tentativas e uma impressora
 * desligada por uns 6 minutos deixava o cupom parado até alguém reenviar. Sem data confiável, continua tentando.
 */
export function giveUp(job, now = Date.now()) {
  return Number(job.attempts || 1) >= 20 && now - Date.parse(job.created_at) > 3 * 3600 * 1000;
}

/** Repete uma chamada ao banco até dar certo (queda de internet), esperando cada vez mais, por até ~10 min. */
export async function retryRpc(call, { tries = 40, wait = (n) => Math.min(30000, 2000 * n), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let last;
  for (let n = 1; n <= tries; n++) {
    try {
      const { error } = await call();
      if (!error) return true;
      last = error;
    } catch (err) {
      last = err;
    }
    if (n < tries) await sleep(wait(n));
  }
  log('[bridge] Banco não respondeu depois de várias tentativas:', last?.message || last);
  return false;
}

/** Imprime (ou simula) um único job. Lança erro em caso de falha. */
export async function printJob(job, config) {
  const { target, address } = resolvePrinter(config, job.sector);
  const receipt = buildTicket(job, config);

  if (config.mode === 'simulate') {
    const file = await writeSimulated(config.outputDir, target, job, receipt);
    return { printer: `SIMULADO:${target}`, detail: file };
  }

  if (!address) {
    throw new Error(`Nenhuma impressora configurada para ${target}. Defina PRINTER_${target} no .env.`);
  }
  try {
    await sendRaw(address, receipt.toBuffer(), config.printTimeoutMs);
  } catch (err) {
    err.printerTarget = target; // a falha foi da impressora, não do banco
    throw err;
  }
  return { printer: `${target}@${address.label}`, detail: address.label, target };
}

/**
 * Espeto "com acompanhamento": a churrasqueira faz o espeto e a cozinha monta
 * arroz, vinagrete, farofa e purê. Gera uma cópia do cupom para a COZINHA só com esses itens.
 */
export function sideDishCopy(job) {
  // Pedido novo: o banco já cria o cupom da cozinha; a cópia aqui saía em dobro. Só o cancelamento precisa dela.
  if (job.sector !== 'GRILL' || job.kind !== 'CANCEL') return null;
  const items = (job.items || []).filter((item) =>
    /acompanhamento/i.test(item.name || '') ||
    /(?:arroz|bai[aã]o|pur[eê]|vinagrete|farofa|salada|mandioca|batata|fritas)/i.test(item.notes || '')
  );
  if (!items.length) return null;
  return { ...job, id: `${job.id}-acomp`, sector: 'KITCHEN', items };
}

/**
 * Via de conferência / expedição (Delivery e Retirada):
 * Sai no CAIXA se configurado (PRINTER_CASHIER); senão, na CHURRASQUEIRA se o pedido tem espeto, ou na COZINHA.
 */
export function deliverySummarySector(orderType, itemSectors) {
  return (itemSectors || []).includes('GRILL') || !(itemSectors || []).length ? 'GRILL' : 'KITCHEN';
}

/**
 * Delivery/retirada: um cupom só com o pedido inteiro, no setor principal (churrasqueira se tiver
 * espeto; senão cozinha; senão bar). A bebida não sai separada. A cozinha, se tiver o que preparar
 * num pedido com espeto, continua recebendo o cupom dela. Sem saber os itens, imprime como veio.
 */
export function deliveryPrintPlan(job, rows) {
  if (job.kind !== 'ORDER' || job.origin !== 'DELIVERY' || job.is_reprint || !rows?.length) return { skip: false, items: job.items };
  const sectors = rows.map((row) => row.sector);
  const main = ['GRILL', 'KITCHEN', 'BAR'].find((sector) => sectors.includes(sector));
  if (job.sector === main) {
    return {
      skip: false,
      items: rows.map((row) => ({ name: row.product_name, quantity: row.quantity, unit_price: row.unit_price, doneness: row.doneness, notes: row.notes, sector: row.sector })),
    };
  }
  return { skip: job.sector === 'BAR', items: job.items };
}

/**
 * Cupons do mesmo pedido na fila → linhas no formato de delivery_order_items (um cupom por setor).
 * O espeto "com acompanhamento" está no cupom da churrasqueira E no da cozinha: vale só o do primeiro
 * setor, senão sai em dobro no cupom único. Linhas iguais dentro do mesmo setor são itens de verdade.
 */
export function jobsToRows(jobs) {
  const rows = [];
  for (const sector of ['GRILL', 'KITCHEN', 'BAR']) {
    const names = new Set(rows.map((row) => row.product_name));
    for (const it of (jobs || []).find((j) => j.sector === sector)?.items || []) {
      if (names.has(it.name)) continue;
      rows.push({ product_name: it.name, quantity: it.quantity, unit_price: it.unit_price, doneness: it.doneness, notes: it.notes, sector });
    }
  }
  return rows;
}

/**
 * Consome a fila print_queue do Supabase:
 *  - acorda imediatamente em cada INSERT (Realtime)
 *  - e faz polling periódico como garantia (queda de internet, Realtime fora)
 */
export class PrintWorker {
  constructor(config) {
    this.restricted = Boolean(config.anonKey && config.printerEmail && config.printerPassword);
    if (!config.supabaseUrl || (!this.restricted && !config.serviceRoleKey)) {
      throw new Error('Defina no .env: SUPABASE_URL + SUPABASE_ANON_KEY + PRINTER_EMAIL + PRINTER_PASSWORD (recomendado) ou SUPABASE_SERVICE_ROLE_KEY.');
    }
    this.config = config;
    this.supabase = createClient(config.supabaseUrl, this.restricted ? config.anonKey : config.serviceRoleKey, {
      // Qual loja: public = Sabor da Carne, pontox = Sanduba do Del
      db: { schema: config.dbSchema },
      auth: { persistSession: false, autoRefreshToken: this.restricted },
      // Queda de internet: sem limite de tempo uma consulta pode ficar pendurada para sempre e travar a fila.
      global: { fetch: fetchWithTimeout(config.requestTimeoutMs || 15000) },
    });
    // No acesso restrito as RPCs passam pelos wrappers printer_* (checam se o usuário é a impressora)
    this.rpcName = (name) => (this.restricted ? `printer_${name}` : name);
    this.ledger = createLedger(config.ledgerFile);
    this.finder = createFinder({ printers: config.printers || {}, file: config.finderFile, log });
    /** Resultado da última impressão em cada impressora (o painel mostra isso, e não um "ligada" fixo). */
    this.printerState = {};
    this.running = false;
    this.busy = false;
    this.again = false;
    this.stats = { printed: 0, failed: 0, lastError: null, lastJobAt: null, startedAt: new Date().toISOString() };
    this.latestProbe = null;
    this.heartbeatTimer = null;
  }

  async signIn() {
    const { error } = await this.supabase.auth.signInWithPassword({
      email: this.config.printerEmail,
      password: this.config.printerPassword,
    });
    if (error) throw new Error(`Login do usuário da impressora falhou: ${error.message}`);
  }

  /**
   * Login vencido (PC dormiu ou ficou muito tempo sem internet): renova na hora em vez de
   * esperar o relógio interno; se a renovação não der, faz o login de novo. No máximo 1 vez a cada 20 s.
   */
  async recoverSession(err) {
    if (!this.restricted) return;
    // Depois de horas sem internet o login some sem avisar que foi isso: confere se ainda existe
    if (!isAuthError(err)) {
      const session = await this.supabase.auth.getSession().then((r) => r.data?.session, () => true);
      if (session) return;
    }
    if (Date.now() - (this.lastRelogin || 0) < 20000) return;
    this.lastRelogin = Date.now();
    log('[bridge] Login vencido — renovando...');
    try {
      const { error } = await this.supabase.auth.refreshSession();
      if (error) await this.signIn();
      log('[bridge] ✔ Login renovado.');
    } catch (e) {
      log('[bridge] Não consegui renovar o login agora (tento de novo em seguida):', e.message);
    }
  }

  async start() {
    this.running = true;
    if (this.restricted) {
      // Energia volta antes da internet: espera ligado, em vez de fechar e abrir em sequência
      for (;;) {
        try { await this.signIn(); break; } catch (err) {
          log('[bridge] Ainda sem acesso ao banco (tento de novo em 5s):', err.message);
          await new Promise((r) => setTimeout(r, 5000));
          if (!this.running) return;
        }
      }
      log(`[bridge] Logado com acesso restrito (${this.config.printerEmail}).`);
    }
    log(`[bridge] Iniciado em modo ${this.config.mode.toUpperCase()} como "${this.config.workerName}".`);

    this.channel = this.supabase
      .channel('print-queue-bridge')
      .on('postgres_changes', { event: 'INSERT', schema: this.config.dbSchema, table: 'print_queue' }, () => this.tick())
      .on('postgres_changes', { event: 'UPDATE', schema: this.config.dbSchema, table: 'print_queue' }, (payload) => {
        if (payload.new?.status === 'PENDING') this.tick();
      })
      .on('postgres_changes', { event: 'UPDATE', schema: this.config.dbSchema, table: 'restaurant_settings' }, () => {
        this.templatesAt = 0;
        log('[bridge] Modelos de impressão invalidados (config alterada).');
      })
      .subscribe((status) => {
        log(`[bridge] Realtime: ${status}`);
        if (status === 'CHANNEL_ERROR' || status === 'CLOSED') {
          log('[bridge] ⚠ WebSocket desconectado — operando em modo polling até reconexão.');
        } else if (status === 'SUBSCRIBED') {
          log('[bridge] ✔ WebSocket conectado.');
          this.reportHeartbeat();
          this.tick();
        }
      });

    this.timer = setInterval(() => this.tick(), this.config.pollIntervalMs);

    // 1. Notificação inicial do bridge ao banco
    log('[bridge] 🚀 Bridge conectado ao banco. Pronto para processar pedidos.');
    await this.reportHeartbeat();

    // 2. Heartbeat leve a cada 20 segundos para manter o PC da loja marcado como online no painel.
    // NÃO fazemos conexões TCP contínuas nas impressoras para NUNCA disputar ou travar a porta 9100 com o Anota AI.
    this.heartbeatTimer = setInterval(() => this.reportHeartbeat(), 20000);
    // Versão: logo após o 1º sinal de vida (a linha 'default' já existe) e a cada 10 min
    setTimeout(() => this.reportVersion(), 5000);
    this.versionTimer = setInterval(() => this.reportVersion(), 10 * 60 * 1000);

    await this.tick();
  }

  async stop() {
    this.running = false;
    clearInterval(this.timer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.versionTimer) clearInterval(this.versionTimer);
    if (this.channel) await this.supabase.removeChannel(this.channel);
  }

  /**
   * Atualiza o batimento cardíaco do daemon no Supabase (PC da loja online).
   * Mantém as impressoras registradas sem abrir conexões invasivas no socket TCP,
   * garantindo que a porta 9100 fique 100% livre para o Anota AI.
   */
  async reportHeartbeat() {
    try {
      await this.recheckPrinters();
      const grill = this.printerState.GRILL;
      const kitchen = this.printerState.KITCHEN;
      const payload = {
        id: 'default',
        worker_name: this.config.workerName,
        mode: this.config.mode,
        last_heartbeat: new Date().toISOString(),
        grill_online: grill?.ok !== false,
        grill_error: grill?.ok === false ? grill.error : null,
        grill_ip: this.config.printers.GRILL?.label ?? null,
        kitchen_online: kitchen?.ok !== false,
        kitchen_error: kitchen?.ok === false ? kitchen.error : null,
        kitchen_ip: this.config.printers.KITCHEN?.label ?? null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await this.supabase.from('printer_status').upsert(payload);
      if (error) {
        log('[bridge] Falha ao gravar heartbeat no banco:', error.message);
      }
      return payload;
    } catch (err) {
      log('[bridge] Erro no heartbeat do bridge:', err.message);
      return null;
    }
  }

  /** Só a impressora que falhou é testada de novo (conecta e fecha, não imprime): some do aviso quando volta. */
  async recheckPrinters() {
    await Promise.all(Object.entries(this.printerState).filter(([, state]) => !state.ok).map(async ([target]) => {
      const address = this.config.printers[target];
      if (address && (await probe(address)).ok) this.printerState[target] = { ok: true };
    }));
  }

  /** Impressora não respondeu: marca no painel e procura na rede da loja, sem segurar a fila. */
  async printerFailed(target, message) {
    try {
      const wasOk = this.printerState[target]?.ok !== false;
      this.printerState[target] = { ok: false, error: this.printerState[target]?.error || message };
      if (wasOk) void this.reportHeartbeat();
      const result = await this.finder.search(target);
      if (!result) return;
      for (const key of result.moved) this.printerState[key] = { ok: true };
      if (this.printerState[target]?.ok === false) this.printerState[target].error = `${message} [${result.note}]`;
      await this.reportHeartbeat();
    } catch (err) {
      log('[bridge] Busca da impressora falhou:', err.message);
    }
  }

  /** Versão instalada (version.json do atualizador) no banco, à parte do sinal de vida: sem a coluna (00079) só não grava. */
  async reportVersion() {
    try {
      const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'version.json');
      const sha = JSON.parse(await fs.readFile(file, 'utf8')).sha || 'desconhecida';
      const { error } = await this.supabase.from('printer_status')
        .update({ bridge_version: String(sha).slice(0, 7), bridge_version_at: new Date().toISOString() }).eq('id', 'default');
      if (error) log('[bridge] Versão não gravada no banco:', error.message);
    } catch {
      // sem version.json (rodando sem o atualizador): nada a informar
    }
  }

  /** Testa o socket TCP de cada impressora e publica o status em tempo real no Supabase. */
  async probeAndReportHeartbeat() {
    try {
      const grillResult = this.config.printers.GRILL ? await probe(this.config.printers.GRILL) : { ok: false, error: 'não configurada' };
      const kitchenResult = this.config.printers.KITCHEN ? await probe(this.config.printers.KITCHEN) : { ok: false, error: 'não configurada' };

      this.latestProbe = {
        GRILL: { address: this.config.printers.GRILL?.label ?? null, ...grillResult },
        KITCHEN: { address: this.config.printers.KITCHEN?.label ?? null, ...kitchenResult },
        at: new Date().toISOString(),
      };

      const payload = {
        id: 'default',
        worker_name: this.config.workerName,
        mode: this.config.mode,
        last_heartbeat: new Date().toISOString(),
        grill_online: Boolean(grillResult.ok),
        grill_ip: this.config.printers.GRILL?.label ?? null,
        grill_latency_ms: grillResult.ms ?? null,
        grill_error: grillResult.error ? String(grillResult.error) : null,
        kitchen_online: Boolean(kitchenResult.ok),
        kitchen_ip: this.config.printers.KITCHEN?.label ?? null,
        kitchen_latency_ms: kitchenResult.ms ?? null,
        kitchen_error: kitchenResult.error ? String(kitchenResult.error) : null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await this.supabase.from('printer_status').upsert(payload);
      if (error) {
        log('[bridge] Falha ao gravar status no banco:', error.message);
      }
      return payload;
    } catch (err) {
      log('[bridge] Erro no teste de conexao das impressoras:', err.message);
      return null;
    }
  }

  async tick() {
    if (!this.running) return;
    // Vigia: se uma rodada ficou presa mais de 2 min (queda de rede no meio), libera para recomeçar.
    if (this.busy && Date.now() - (this.busySince || 0) > 120000) {
      log('[bridge] ⚠ Rodada anterior travou (provável queda de internet) — recomeçando.');
      this.busy = false;
    }
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    this.busySince = Date.now();
    try {
      do {
        this.again = false;
        const { data: jobs, error } = await this.supabase.rpc(this.rpcName('claim_print_jobs'), {
          p_worker: this.config.workerName,
          p_limit: 10,
        });
        if (error) throw new Error(`Falha ao buscar fila: ${error.message}`);
        if (this.offlineSince) {
          log(`[bridge] ✔ Internet voltou (fora por ${Math.round((Date.now() - this.offlineSince) / 1000)}s) — retomando a fila.`);
          this.offlineSince = null;
          this.reportHeartbeat();
        }
        if (jobs?.length) {
          // Setores diferentes em paralelo; mesma impressora é serializada no transporte
          await Promise.all(jobs.map((job) => this.handle(job)));
          this.again = true;
        }
      } while (this.again && this.running);
    } catch (err) {
      this.stats.lastError = err.message;
      if (!this.offlineSince) this.offlineSince = Date.now();
      log('[bridge] ERRO:', err.message);
      await this.recoverSession(err);
    } finally {
      this.busy = false;
    }
  }

  /** Modelos de impressão salvos no painel (cache de 30s; em falha usa o último/padrão). */
  async loadTemplates() {
    if (this.templatesAt && Date.now() - this.templatesAt < 30000) return this.templates;
    const { data, error } = await this.supabase.from('restaurant_settings').select('print_templates, print_paper_width').limit(1).maybeSingle();
    if (error) log('[bridge] Modelos de impressão indisponíveis, usando padrão:', error.message);
    else {
      this.templates = data?.print_templates || null;
      // Largura escolhida no painel: 58mm = 32 colunas; 80mm = valor do .env (padrão 48)
      this.paperColumns = data?.print_paper_width === '58mm' ? 32 : null;
    }
    this.templatesAt = Date.now();
    return this.templates;
  }

  /** Setor onde sai a via de conferência/expedição (Caixa se configurado, senão churrasqueira/cozinha). */
  async summarySector(job) {
    if (this.config?.printers?.CASHIER) return 'CASHIER';
    const orderType = job.payload?.order_type;
    const { data, error } = await this.supabase.from('delivery_order_items').select('sector').eq('delivery_order_id', job.order_id);
    if (error) log('[bridge] Setores do pedido indisponíveis, via de conferência vai para a churrasqueira:', error.message);
    return deliverySummarySector(orderType, (data || []).map((row) => row.sector));
  }

  /** Dados do cliente para a etiqueta de delivery (nome, telefone, endereço, pagamento). */
  async enrich(job) {
    if (!['ORDER', 'CANCEL'].includes(job.kind) || job.origin !== 'DELIVERY') return job;
    const { data, error } = await this.supabase
      .from('delivery_orders')
      .select('customer_name, phone, address_street, address_number, address_neighborhood, address_complement, address_reference, payment_method, cash_change_for, paid_at, subtotal, delivery_fee, total, notes, created_at')
      .eq('id', job.order_id)
      .maybeSingle();
    if (error) log('[bridge] Sem dados do cliente para a etiqueta:', error.message);
    return data ? { ...job, delivery: data } : job;
  }

  /** Sanduba: previsão de entrega e combos que levam bebida. Falhou a leitura: o cupom sai sem esses dados. */
  async brandExtras(job) {
    if (!this.config.logo || job.origin !== 'DELIVERY') return {};
    try {
      const names = [...new Set((job.items || []).map((i) => i.name))];
      const [settings, products] = await Promise.all([
        this.supabase.from('restaurant_settings').select('delivery_eta, pickup_eta, address, pix_merchant_city').limit(1).maybeSingle(),
        this.supabase.from('products').select('name, description').in('name', names),
      ]);
      return {
        deliveryEta: settings.data?.delivery_eta,
        pickupEta: settings.data?.pickup_eta,
        // Cidade para o QR Code do mapa: "LAGO DA PEDRA - MA" (a sigla vem do fim do endereço da loja)
        city: [settings.data?.pix_merchant_city, /[/\-,\s]([A-Z]{2})\s*$/.exec(settings.data?.address || '')?.[1]].filter(Boolean).join(' - '),
        drinkNames: (products.data || []).filter((p) => hasDrink({ items: [{ name: p.description }] })).map((p) => p.name),
      };
    } catch (err) {
      log('[bridge] Previsão/bebida indisponíveis, cupom sai sem elas:', err.message);
      return {};
    }
  }

  async handle(job) {
    const label = `${job.kind} #${job.order_number} [${job.sector}]`;
    const attempt = Number(job.attempts || 1);
    if (this.ledger.has(job.id)) {
      // Já saiu no papel; a queda foi antes de avisar o banco
      await this.complete(job.id, true, null, 'JA_IMPRESSO');
      log(`[bridge] – ${label} já tinha sido impresso antes da queda: só dei baixa`);
      return;
    }
    if (/^Reenvio após queda/.test(job.reprint_reason || '') && !/-REP-/.test(job.idempotency_key || '') && this.ledger.neverPrinted(job)) {
      job = { ...job, is_reprint: false, reprint_reason: null };
    }
    try {
      // Via de conferência/expedição do delivery e retirada:
      if (job.kind === 'DELIVERY_SUMMARY') {
        if (process.env.PRINT_DELIVERY_SUMMARY === 'false') {
          await this.complete(job.id, true, null, 'DISPENSADO');
          log(`[bridge] – ${label} dispensado (PRINT_DELIVERY_SUMMARY=false)`);
          return;
        }
        const sector = await this.summarySector(job);
        if (sector) job = { ...job, sector };
      }
      if (job.kind === 'ORDER' && job.origin === 'DELIVERY' && !job.is_reprint) {
        const { data, error } = await this.supabase.from('delivery_order_items')
          .select('product_name, quantity, unit_price, doneness, notes, sector').eq('delivery_order_id', job.order_id);
        if (error) log('[bridge] Itens do pedido indisponíveis, cupom sai só com o setor:', error.message);
        let rows = data;
        if (!rows?.length) {
          // Usuário da impressora não lê delivery_order_items (RLS): monta o pedido pelos cupons do mesmo pedido na fila.
          const { data: jobs } = await this.supabase.from('print_queue')
            .select('sector, items').eq('order_id', job.order_id).eq('kind', 'ORDER').eq('origin', 'DELIVERY').eq('is_reprint', false);
          rows = jobsToRows(jobs);
        }
        const plan = deliveryPrintPlan(job, rows);
        if (plan.skip) {
          await this.complete(job.id, true, null, 'DISPENSADO');
          log(`[bridge] – ${label} dispensado (já está no cupom único)`);
          return;
        }
        job = { ...job, items: plan.items };
      }
      const templates = await this.loadTemplates();
      const printConfig = { ...this.config, templates, ...(this.paperColumns ? { paperColumns: this.paperColumns } : {}) };
      const { drinkNames, ...etas } = await this.brandExtras(job);
      Object.assign(printConfig, etas);
      const enriched = { ...(await this.enrich(job)), ...(drinkNames ? { drink_names: drinkNames } : {}) };
      const result = await printJob(enriched, printConfig);
      this.ledger.add(job.id);
      await this.complete(job.id, true, null, result.printer);
      this.stats.printed++;
      this.stats.lastJobAt = new Date().toISOString();
      if (result.target) {
        this.printerState[result.target] = { ok: true };
        void this.finder.learn(result.target).catch(() => {});
      }
      log(`[bridge] ✔ ${label} -> ${result.detail}`);
      const copy = sideDishCopy(enriched);
      if (copy) {
        // Falha na cópia não desfaz o cupom da churrasqueira (já impresso)
        try {
          const copyResult = await printJob(copy, printConfig);
          log(`[bridge] ✔ ${job.kind} #${job.order_number} [ACOMPANHAMENTO -> KITCHEN] -> ${copyResult.detail}`);
        } catch (copyErr) {
          this.stats.lastError = copyErr.message;
          log(`[bridge] ✖ Cópia dos acompanhamentos #${job.order_number} falhou: ${copyErr.message}`);
        }
      }
    } catch (err) {
      if (err.printerTarget) void this.printerFailed(err.printerTarget, err.message);
      if (!giveUp(job)) {
        // No máximo 30 s de espera: impressora religada volta a imprimir quase na hora
        const backoffSchedule = [3000, 5000, 8000, 12000, 20000, 30000];
        const backoffMs = backoffSchedule[Math.min(attempt - 1, backoffSchedule.length - 1)];
        log(`[bridge] ↻ ${label} falhou (tentativa ${attempt}), retentando em ${backoffMs / 1000}s: ${err.message}`);
        // Sem internet o re-enfileirar falhava e o cupom ficava preso; agora insiste até o banco responder.
        setTimeout(() => {
          retryRpc(() => this.supabase.rpc(this.rpcName('requeue_print_job'), { p_job_id: job.id, p_error: err.message }))
            .then(() => this.tick());
        }, backoffMs);
      } else {
        await this.complete(job.id, false, err.message, null);
        this.stats.failed++;
        this.stats.lastError = err.message;
        log(`[bridge] ✖ ${label} falhou por mais de 3 horas, desisti: ${err.message}`);
      }
    }
  }

  async complete(id, success, error, printer) {
    // Cupom já impresso: insiste em avisar o banco, senão ele seria impresso de novo como 2ª via.
    await retryRpc(() => this.supabase.rpc(this.rpcName('complete_print_job'), {
      p_job_id: id,
      p_success: success,
      p_error: error,
      p_printer: printer,
    }), { tries: 8 });
  }
}
