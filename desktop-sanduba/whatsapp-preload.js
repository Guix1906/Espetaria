// Script injetado exclusivamente na área do WhatsApp Web do programa do PC do Sanduba do Del.
// Dentro da conversa de um cliente mostra o botão "Lançar pedido", que lê o número e o nome e manda
// para o painel abrir o pedido já preenchido.
const { ipcRenderer, webFrame } = require('electron');

/**
 * Quem é a conversa aberta, pela lista interna do WhatsApp Web (só leitura). É o caminho principal: desde 2026 quase
 * toda conversa usa um código no lugar do telefone ("...@lid"), e o número não aparece na tela para ser lido.
 * null = o WhatsApp mudou por dentro; aí vale a leitura da tela, mais abaixo.
 */
const READ_OPEN_CHAT = `(() => {
  try {
    const chat = window.require('WAWebCollections').Chat.getActive();
    if (!chat) return { kind: 'none' };
    const id = chat.id;
    if (id.server !== 'lid' && id.server !== 'c.us') return { kind: 'group' };
    const contact = chat.contact || {};
    let phone = id.server === 'c.us' ? id : contact.phoneNumber;
    if (!phone) { try { phone = window.require('WAWebApiContact').getPhoneNumber(id); } catch {} }
    return { kind: 'customer', phone: phone && phone.user ? '+' + phone.user : '', name: String(contact.name || contact.verifiedName || contact.pushname || '') };
  } catch { return null; }
})()`;

const readOpenChat = () => webFrame.executeJavaScript(READ_OPEN_CHAT).catch(() => null);

const STATUS_WORDS = /^(online|digitando\.\.\.|gravando áudio\.\.\.|visto por último|clique para dados do contato|conta comercial|business account|dados do contato|pesquisar|mais opções)$/i;
const BIDI_MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0]/g;

function cleanStr(text) {
  return String(text || '').replace(BIDI_MARKS, ' ').replace(/\s+/g, ' ').trim();
}

function isPhoneLike(text) {
  const cleaned = cleanStr(text);
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 14) return false;
  return /^\+?[\d\s().-]+$/.test(cleaned);
}

function normalizeBrPhone(raw) {
  const digits = cleanStr(raw).replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) return digits.slice(2, 13);
  if (digits.length >= 10 && digits.length <= 11) return digits;
  return digits.slice(0, 11);
}

// Extrai telefone brasileiro mesmo dentro de texto maior (com ou sem +55, DDD e hífen)
const BR_PHONE_REGEX = /(?:\+?55[\s.\-()]*)?(?:\(?\d{2}\)?[\s.\-]*)?(?:9[\s.\-]?)?\d{4}[\s.\-]+\d{4}\b/;
const BR_PHONE_COMPACT_REGEX = /\b55(\d{10,11})\b/;

function extractPhoneFromText(raw) {
  const cleaned = cleanStr(raw);
  if (!cleaned) return '';
  const m = cleaned.match(BR_PHONE_REGEX);
  if (m) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 10) return normalizeBrPhone(digits);
  }
  const c = cleaned.match(BR_PHONE_COMPACT_REGEX);
  if (c) return normalizeBrPhone(c[1]);
  return '';
}

function findPhoneInElements(root) {
  if (!root) return '';
  // Links tel:
  const telLink = root.querySelector('a[href^="tel:"]');
  if (telLink) {
    const href = (telLink.getAttribute('href') || '').replace(/^tel:/i, '');
    if (isPhoneLike(href)) return normalizeBrPhone(href);
  }
  // Primeiro tenta elementos curtos (evita confundir com texto de mensagens)
  const nodes = root.querySelectorAll('span[dir="auto"], span[title], button, h2, h1, div[role="button"] span, span.selectable-text');
  for (const el of nodes) {
    const text = cleanStr(el.getAttribute('title') || el.textContent || '');
    if (!text || text.length > 36) continue;
    if (isPhoneLike(text)) return normalizeBrPhone(text);
    const extracted = extractPhoneFromText(text);
    if (extracted) return extracted;
  }
  // Fallback: texto completo do elemento (útil para header ou drawer)
  return extractPhoneFromText(root.innerText || root.textContent || '');
}

function getRightDrawerElements() {
  const results = [];
  const selectors = [
    '[data-testid="contact-info-drawer"]',
    'div[data-animate-modal-popup="true"]',
    'span[data-testid="drawer-right"]',
    'section',
    'aside',
    '[role="region"]',
  ];
  for (const sel of selectors) {
    const els = document.querySelectorAll(sel);
    for (const el of els) {
      if (el.id === 'pane-side' || el.closest('#pane-side')) continue;
      if (el.id === 'main' || el.closest('#main')) continue;
      if (el.id === 'sanduba-wa-order-rail') continue;
      results.push(el);
    }
  }
  return results;
}

function readSideDrawerPhone() {
  for (const panel of getRightDrawerElements()) {
    const found = findPhoneInElements(panel);
    if (found) return found;
  }
  // Último fallback: varre o texto de qualquer painel visível à direita do #main
  const main = document.querySelector('#main');
  if (main && main.parentElement) {
    for (const sibling of main.parentElement.children) {
      if (sibling === main || sibling.id === 'pane-side' || sibling.contains(main)) continue;
      const found = findPhoneInElements(sibling);
      if (found) return found;
    }
  }
  return '';
}

function findDrawerCloseButton() {
  const candidates = document.querySelectorAll(
    '[data-testid="btn-closer-drawer"], button[aria-label="Fechar"], div[role="button"][aria-label="Fechar"], button[aria-label="Close"], span[data-icon="x"]',
  );
  for (const el of candidates) {
    if (!el.closest('#main') && !el.closest('#pane-side')) {
      return el.closest('button, div[role="button"]') || el;
    }
  }
  return null;
}

/** Tenta obter nome e telefone da conversa aberta no WhatsApp Web. */
function readActiveChatCustomerSync() {
  const main = document.querySelector('#main');
  let name = '';
  let phone = '';

  if (main) {
    const header = main.querySelector('header');
    if (header) {
      const titleCandidates = header.querySelectorAll(
        '[data-testid="conversation-info-header-chat-title"], span[dir="auto"][title], span[title], h2, span[dir="auto"]',
      );
      for (const el of titleCandidates) {
        const text = cleanStr(el.getAttribute('title') || el.textContent || '');
        if (!text || STATUS_WORDS.test(text)) continue;
        if (isPhoneLike(text)) {
          if (!phone) phone = normalizeBrPhone(text);
        } else if (!name && text.length <= 80) {
          name = text;
        }
        if (name && phone) break;
      }
      if (!phone) phone = findPhoneInElements(header);
    }

    // JID nas mensagens (1:1: *@c.us ou *@s.whatsapp.net)
    if (!phone) {
      const msgNodes = main.querySelectorAll('[data-id]');
      for (let i = msgNodes.length - 1; i >= 0; i -= 1) {
        const dataId = msgNodes[i].getAttribute('data-id') || '';
        const match = dataId.match(/(?:^|_)(\d{10,14})@(?:c\.us|s\.whatsapp\.net)(?:_|$)/);
        if (match) {
          phone = normalizeBrPhone(match[1]);
          break;
        }
      }
    }

    // Fallback: data-pre-plain-text nas mensagens recebidas ("[14:22, 28/12/2026] Nome ou +55 ...:")
    if (!phone || !name) {
      const preNodes = main.querySelectorAll('.message-in [data-pre-plain-text], [data-pre-plain-text]');
      for (let i = preNodes.length - 1; i >= 0; i -= 1) {
        const pre = cleanStr(preNodes[i].getAttribute('data-pre-plain-text') || '');
        const m = pre.match(/\]\s*([^:]{2,60}):\s*$/);
        if (!m) continue;
        const sender = cleanStr(m[1]);
        if (!sender || STATUS_WORDS.test(sender)) continue;
        const extracted = extractPhoneFromText(sender);
        if (isPhoneLike(sender) || extracted) {
          if (!phone) phone = extracted || normalizeBrPhone(sender);
        } else if (!name) {
          name = sender;
        }
        if (name && phone) break;
      }
    }
  }

  // Fallback: painel lateral de dados do contato já aberto
  if (!phone) {
    phone = readSideDrawerPhone();
  }

  // Se só veio número no título, não joga número como nome
  if (name && isPhoneLike(name)) {
    if (!phone) phone = normalizeBrPhone(name);
    name = '';
  }

  return { name, phone };
}

function fireRealClick(el) {
  if (!el) return;
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    const Evt = type.startsWith('pointer') && typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    el.dispatchEvent(new Evt(type, { bubbles: true, cancelable: true, view: window }));
  }
}

function getHeaderInfoTarget() {
  const header = document.querySelector('#main header');
  if (!header) return null;
  const direct =
    header.querySelector('[data-testid="conversation-info-header"]') ||
    header.querySelector('[data-testid="conversation-info-header-chat-title"]');
  if (direct) return direct;
  // Evita botões de ação (pesquisar, vídeo, ligação, menu, voltar)
  const avoid = /pesquis|search|ligar|call|vídeo|video|menu|mais opções|more|voltar|back|fechar|close/i;
  const buttons = header.querySelectorAll('div[role="button"], button');
  for (const btn of buttons) {
    const aria = cleanStr(btn.getAttribute('aria-label') || '');
    if (aria && avoid.test(aria)) continue;
    const text = cleanStr(btn.innerText || btn.textContent || '');
    if (text && !STATUS_WORDS.test(text)) return btn;
  }
  return header.querySelector('h2, span[dir="auto"][title], span[dir="auto"]');
}

function collectPhonesOutsideChat() {
  const found = new Set();
  const main = document.querySelector('#main');
  const pane = document.querySelector('#pane-side');
  const rail = document.getElementById('sanduba-wa-order-rail');
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walk.nextNode())) {
    const parent = node.parentElement;
    if (!parent) continue;
    if ((main && main.contains(parent)) || (pane && pane.contains(parent)) || (rail && rail.contains(parent))) continue;
    const raw = cleanStr(node.nodeValue || '');
    if (!raw || raw.length > 60) continue;
    const phone = extractPhoneFromText(raw) || (isPhoneLike(raw) ? normalizeBrPhone(raw) : '');
    if (phone && phone.length >= 10) found.add(phone);
  }
  return found;
}

/** Se o número não estava visível (contato salvo / @lid), abre rapidinho "Dados do contato" e lê o número. */
async function readActiveChatCustomer() {
  const open = await readOpenChat();
  if (open?.phone) return { name: open.name, phone: open.phone };

  const result = readActiveChatCustomerSync();
  if (open?.name) result.name = open.name;
  if (result.phone) return result;

  const headerClickTarget = getHeaderInfoTarget();
  if (headerClickTarget) {
    const alreadyHadClose = Boolean(findDrawerCloseButton());
    const beforePhones = collectPhonesOutsideChat();
    fireRealClick(headerClickTarget);
    for (let attempt = 0; attempt < 20 && !result.phone; attempt += 1) {
      await new Promise((r) => setTimeout(r, 100));
      result.phone = readSideDrawerPhone() || [...collectPhonesOutsideChat()].find((p) => !beforePhones.has(p)) || '';
    }
    if (!alreadyHadClose) {
      const closeBtn = findDrawerCloseButton();
      if (closeBtn) fireRealClick(closeBtn);
    }
  }
  return result;
}

/** Botão só com a conversa de um cliente aberta (grupo não faz pedido), logo acima da caixa de mensagem. */
async function updateRail() {
  const rail = document.getElementById('sanduba-wa-order-rail');
  if (!rail) return;
  const main = document.querySelector('#main');
  const box = main?.getBoundingClientRect();
  const footer = main?.querySelector('footer');
  let show = Boolean(box && box.width > 120 && box.height > 120 && (footer || main.querySelector('[contenteditable="true"], [role="textbox"]')));
  if (show) show = (await readOpenChat())?.kind !== 'group';
  if (show) {
    // Acompanha a conversa quando os dados do contato abrem ao lado e deixa livre a seta de descer do WhatsApp
    const footerTop = footer?.getBoundingClientRect().top || window.innerHeight - 62;
    rail.style.right = `${Math.max(0, window.innerWidth - box.right) + 74}px`;
    rail.style.bottom = `${window.innerHeight - footerTop + 14}px`;
  }
  rail.style.display = show ? 'flex' : 'none';
}

function mountOrderButton() {
  if (!document.body) return;
  if (document.getElementById('sanduba-wa-order-rail')) return;

  const rail = document.createElement('div');
  rail.id = 'sanduba-wa-order-rail';
  rail.style.position = 'fixed';
  rail.style.zIndex = '2147483647';
  rail.style.display = 'none';
  rail.style.flexDirection = 'column';
  rail.style.alignItems = 'flex-end';
  rail.style.fontFamily = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

  const btn = document.createElement('button');
  btn.id = 'sanduba-wa-order-btn';
  btn.type = 'button';
  btn.title = 'Lançar um pedido com o número e o nome desta conversa';
  btn.style.appearance = 'none';
  btn.style.border = '1px solid rgba(255,255,255,0.22)';
  btn.style.borderRadius = '999px';
  btn.style.background = '#111111';
  btn.style.color = '#ffffff';
  btn.style.padding = '9px 15px 9px 10px';
  btn.style.display = 'flex';
  btn.style.flexDirection = 'row';
  btn.style.alignItems = 'center';
  btn.style.gap = '8px';
  btn.style.cursor = 'pointer';
  btn.style.boxShadow = '0 6px 22px rgba(0,0,0,0.35)';
  btn.style.transition = 'background 150ms ease, transform 150ms ease';
  btn.style.whiteSpace = 'nowrap';

  // Sem innerHTML: o WhatsApp Web usa Trusted Types e bloqueia atribuição de HTML em string.
  const iconWrap = document.createElement('span');
  iconWrap.style.display = 'flex';
  iconWrap.style.alignItems = 'center';
  iconWrap.style.justifyContent = 'center';
  iconWrap.style.width = '30px';
  iconWrap.style.height = '30px';
  iconWrap.style.borderRadius = '999px';
  iconWrap.style.background = '#d92626';
  iconWrap.style.color = '#ffffff';
  iconWrap.style.flexShrink = '0';

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  for (const d of [
    'M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z',
    'M3 6h18',
    'M16 10a4 4 0 0 1-8 0',
  ]) {
    const pathEl = document.createElementNS(svgNS, 'path');
    pathEl.setAttribute('d', d);
    svg.appendChild(pathEl);
  }
  iconWrap.appendChild(svg);

  const label = document.createElement('span');
  label.textContent = 'Lançar pedido';
  label.style.fontSize = '14px';
  label.style.fontWeight = '700';
  label.style.lineHeight = '1';
  label.style.letterSpacing = '0.01em';

  btn.appendChild(iconWrap);
  btn.appendChild(label);

  btn.addEventListener('mouseenter', () => {
    btn.style.background = '#1f1f1f';
    btn.style.transform = 'translateY(-1px)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.background = '#111111';
    btn.style.transform = 'translateY(0)';
  });

  btn.addEventListener('click', () => {
    void (async () => {
      if (btn.disabled) return;
      const prev = label.textContent;
      btn.disabled = true;
      label.textContent = 'Lendo contato...';
      try {
        const customer = await readActiveChatCustomer();
        ipcRenderer.send('ponto:create-order-from-whatsapp', customer);
      } finally {
        label.textContent = prev;
        btn.disabled = false;
      }
    })();
  });

  rail.appendChild(btn);
  document.body.appendChild(rail);
}

// Confere duas vezes por segundo, sem vigiar cada mudança da tela (o WhatsApp muda o tempo todo e ficava pesado)
setInterval(() => {
  mountOrderButton();
  void updateRail();
}, 500);
