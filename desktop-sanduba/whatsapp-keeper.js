// Mantém o WhatsApp Web do programa sempre de pé. Até a 1.0.6, se a página não carregava na primeira vez
// (internet oscilando) ou caía, a aba ficava vazia até fechar e abrir o programa (Sanduba, 29/12).
// Sem nada do Electron aqui dentro: testado em src/lib/__tests__/desktop_sanduba.test.ts.

/** O que está na tela do WhatsApp. "other" = tem conteúdo, mas não a lista de conversas: não mexe (ex.: conectar pelo número). */
const READ_PAGE = `(() => {
  const has = (s) => Boolean(document.querySelector(s));
  if (has('#pane-side, #side, [data-testid="chat-list"]')) return 'chats';
  if (has('canvas, [data-ref]')) return 'login';
  if (has('progress, [role="progressbar"]')) return 'loading';
  return (document.body?.innerText || '').trim().length > 40 ? 'other' : 'blank';
})()`;

const FINE = new Set(['chats', 'login', 'other']);
// Quanto esperar em cada situação antes de carregar de novo (dobra a cada tentativa, até o limite)
const PATIENCE = {
  failed: { first: 3000, max: 30000 },
  crashed: { first: 1000, max: 30000 },
  blank: { first: 30000, max: 5 * 60000 },
  silent: { first: 45000, max: 5 * 60000 },
  loading: { first: 3 * 60000, max: 15 * 60000 }, // baixar as conversas pode demorar: não interromper à toa
};

const patienceFor = (state, attempts) => {
  const rule = PATIENCE[state];
  return rule ? Math.min(rule.max, rule.first * 2 ** Math.min(attempts, 10)) : Infinity;
};

/**
 * @param page { state(): Promise<string>, load(): void } a página do WhatsApp
 * check() roda de tempos em tempos; retry() é o clique na aba: se estiver fora do ar, tenta na hora.
 */
function createKeeper(page, now = Date.now) {
  let state = 'idle';
  let since = now();
  let attempts = 0;
  let checking = false;

  const load = () => {
    attempts += 1;
    since = now();
    page.load();
  };
  const read = async () => {
    const next = await page.state();
    if (next !== state) {
      state = next;
      since = now();
    }
    if (FINE.has(state)) attempts = 0;
    return state;
  };
  const guarded = async (action) => {
    if (checking) return;
    checking = true;
    try {
      await action();
    } finally {
      checking = false;
    }
  };

  return {
    check: () => guarded(async () => {
      await read();
      if (state !== 'idle' && now() - since >= patienceFor(state, attempts)) load();
    }),
    retry: () => guarded(async () => {
      await read();
      if (state === 'idle' || state === 'failed' || state === 'crashed') load();
    }),
    state: () => state,
  };
}

module.exports = { READ_PAGE, createKeeper, patienceFor };