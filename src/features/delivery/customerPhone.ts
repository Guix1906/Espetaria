/** WhatsApp digitado no cardápio (regras puras e testadas). */

/** Só dígitos com DDD: tira o 55 do Brasil (ou o 0) que o preenchimento automático do celular põe na frente. */
export const phoneWithDdd = (raw: string) => raw.replace(/\D/g, '').replace(/^(?:55|0)(?=\d{10,11}$)/, '');

/** Espaço de sobra para "+55 (99) 99999-9999": com o limite justo o navegador cortava o final do número. */
export const PHONE_MAX_LENGTH = 24;

/** (99) 99999-9999 enquanto digita (fixo com 10 dígitos vira (99) 9999-9999). */
export function maskPhone(raw: string) {
  const d = phoneWithDdd(raw).slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  const head = d.length === 11 ? 7 : 6;
  return d.length <= head ? `(${d.slice(0, 2)}) ${d.slice(2)}` : `(${d.slice(0, 2)}) ${d.slice(2, head)}-${d.slice(head)}`;
}

const CHECKED_KEY = 'cardapio-telefone-conferido';
/**
 * Até 29/12 o "+55 99 9..." era cortado e ficava salvo no aparelho como se fosse DDD 55.
 * Esse número é pedido de novo uma única vez; quem é mesmo do DDD 55 digita e não é perguntado outra vez.
 */
export function recoverSavedPhone(phone: string, storage: Pick<Storage, 'getItem' | 'setItem'>): string {
  try {
    if (storage.getItem(CHECKED_KEY)) return phone;
    storage.setItem(CHECKED_KEY, '1');
  } catch { return phone; }
  return /^5599\d{7}$/.test(phone.replace(/\D/g, '')) ? '' : phone;
}
