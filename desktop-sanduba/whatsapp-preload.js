// Script injetado exclusivamente na área do WhatsApp Web do programa do PC do Sanduba do Del.
// Adiciona uma aba fixa no lado direito com o botão "Lançar entrega ou retirada",
// lendo nome e WhatsApp da conversa aberta e enviando para o painel abrir o pedido já preenchido.
const { ipcRenderer } = require('electron');

const STATUS_WORDS = /^(online|digitando\.\.\.|gravando áudio\.\.\.|visto por último|clique para dados do contato|conta comercial|business account)$/i;

function isPhoneLike(text) {
  const digits = text.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 14) return false;
  return /^[\d+\s().-]+$/.test(text.trim());
}

function normalizeBrPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) return digits.slice(2, 13);
  if (digits.length >= 10 && digits.length <= 11) return digits;
  return digits;
}

/** Tenta obter nome e telefone da conversa aberta no WhatsApp Web. */
function readActiveChatCustomer() {
  const main = document.querySelector('#main');
  let name = '';
  let phone = '';

  if (main) {
    const header = main.querySelector('header');
    if (header) {
      // Nome no cabeçalho da conversa
      const titleCandidates = header.querySelectorAll(
        '[data-testid="conversation-info-header-chat-title"], span[dir="auto"][title], span[dir="auto"]',
      );
      for (const el of titleCandidates) {
        const text = (el.getAttribute('title') || el.textContent || '').trim();
        if (!text || STATUS_WORDS.test(text)) continue;
        if (isPhoneLike(text)) {
          if (!phone) phone = normalizeBrPhone(text);
        } else if (!name) {
          name = text;
        }
        if (name && phone) break;
      }
    }

    // Se o cabeçalho não mostrou o número (contato salvo), procura o JID nas mensagens (1:1: *@c.us)
    if (!phone) {
      const msgNodes = main.querySelectorAll('[data-id]');
      for (let i = msgNodes.length - 1; i >= 0; i -= 1) {
        const dataId = msgNodes[i].getAttribute('data-id') || '';
        const match = dataId.match(/(?:^|_)(\d{10,14})@c\.us(?:_|$)/);
        if (match) {
          phone = normalizeBrPhone(match[1]);
          break;
        }
      }
    }
  }

  // Fallback: painel lateral de dados do contato aberto, caso a atendente tenha aberto
  if (!phone) {
    const spans = document.querySelectorAll('section span[dir="auto"], aside span[dir="auto"]');
    for (const el of spans) {
      const text = (el.textContent || '').trim();
      if (isPhoneLike(text)) {
        phone = normalizeBrPhone(text);
        break;
      }
    }
  }

  // Se só veio número no título, não joga número como nome
  if (name && isPhoneLike(name)) {
    if (!phone) phone = normalizeBrPhone(name);
    name = '';
  }

  return { name, phone };
}

function mountOrderButton() {
  if (document.getElementById('sanduba-wa-order-rail')) return;

  const rail = document.createElement('div');
  rail.id = 'sanduba-wa-order-rail';
  rail.style.cssText = [
    'position: fixed',
    'right: 0',
    'top: 50%',
    'transform: translateY(-50%)',
    'z-index: 999999',
    'display: flex',
    'flex-direction: column',
    'align-items: stretch',
    'font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  ].join(';');

  const btn = document.createElement('button');
  btn.id = 'sanduba-wa-order-btn';
  btn.type = 'button';
  btn.title = 'Abrir Lançar entrega ou retirada com os dados desta conversa';
  btn.style.cssText = [
    'appearance: none',
    'border: 1px solid rgba(255,255,255,0.18)',
    'border-right: none',
    'border-radius: 12px 0 0 12px',
    'background: #111111',
    'color: #ffffff',
    'padding: 12px 10px',
    'display: flex',
    'flex-direction: column',
    'align-items: center',
    'gap: 8px',
    'cursor: pointer',
    'box-shadow: -4px 4px 18px rgba(0,0,0,0.28)',
    'transition: background 150ms ease, transform 150ms ease',
    'max-width: 72px',
  ].join(';');

  btn.innerHTML = `
    <span style="display:flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:10px;background:#d92626;color:#fff;flex-shrink:0;">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"></path>
        <path d="M3 6h18"></path>
        <path d="M16 10a4 4 0 0 1-8 0"></path>
      </svg>
    </span>
    <span style="font-size:11px;font-weight:700;line-height:1.2;text-align:center;letter-spacing:0.01em;">
      Lançar entrega ou retirada
    </span>
  `;

  btn.addEventListener('mouseenter', () => {
    btn.style.background = '#1f1f1f';
    btn.style.transform = 'translateX(-2px)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.background = '#111111';
    btn.style.transform = 'translateX(0)';
  });

  btn.addEventListener('click', () => {
    const customer = readActiveChatCustomer();
    ipcRenderer.send('ponto:create-order-from-whatsapp', customer);
  });

  rail.appendChild(btn);
  document.body.appendChild(rail);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountOrderButton, { once: true });
} else {
  mountOrderButton();
}

// Garante que a aba continua visível se o WhatsApp Web recriar o body
const observer = new MutationObserver(() => {
  if (document.body && !document.getElementById('sanduba-wa-order-rail')) {
    mountOrderButton();
  }
});
observer.observe(document.documentElement, { childList: true, subtree: true });
