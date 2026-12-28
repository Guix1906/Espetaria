// Limpa o que veio da conversa do WhatsApp antes de ir para o pedido. Regras puras, testadas em
// src/lib/__tests__/desktop_sanduba.test.ts.

/**
 * Telefone como o sistema guarda: DDD + número, só dígitos, sem o 55.
 * O WhatsApp ainda registra muito celular antigo sem o nono dígito; o cadastro da loja tem sempre 11.
 * Número com "+" veio completo do WhatsApp: se não for do Brasil, volta vazio (o pedido só aceita DDD).
 */
function cleanPhone(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  let digits = raw.replace(/\D/g, '');
  if (/^55\d{10,11}$/.test(digits)) digits = digits.slice(2);
  else if (raw.startsWith('+')) return '';
  if (/^\d{2}[6-9]\d{7}$/.test(digits)) digits = `${digits.slice(0, 2)}9${digits.slice(2)}`;
  return /^\d{10,11}$/.test(digits) ? digits : '';
}

/** Nome sem figurinhas nem marcas invisíveis; só símbolos ou só número volta vazio. */
function cleanName(value) {
  const name = (typeof value === 'string' ? value : '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\s.'&()/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return (name.match(/\p{L}/gu) ?? []).length >= 2 ? name : '';
}

const cleanCustomer = (payload) => ({ name: cleanName(payload?.name), phone: cleanPhone(payload?.phone) });

/** Link "wa.me/55...?text=..." do sistema: volta o endereço da mesma conversa no WhatsApp Web; null se não for. */
function whatsAppWebLink(url) {
  try {
    const link = new URL(url);
    if (link.hostname !== 'wa.me') return null;
    const phone = link.pathname.replace(/\D/g, '');
    if (phone.length < 10) return null;
    return `https://web.whatsapp.com/send?${new URLSearchParams({ phone, text: link.searchParams.get('text') ?? '' })}`;
  } catch {
    return null;
  }
}

const IDLE_SECONDS = 120;
const LONG_IDLE_SECONDS = 30 * 60;
/** Hora de trocar de versão sozinho: ninguém no computador há 2 min e nada pela metade (depois de 30 min, troca de todo jeito). */
const canInstallNow = (idleSeconds, busy) => idleSeconds >= LONG_IDLE_SECONDS || (idleSeconds >= IDLE_SECONDS && !busy);

module.exports = { cleanPhone, cleanName, cleanCustomer, whatsAppWebLink, canInstallNow };
