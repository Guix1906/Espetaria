/** O que o entregador precisa saber de dinheiro (só Sanduba do Del). Contas puras, testadas. */
export interface Charge { total: number | string; payment: string; paid: boolean; change_for: number | string | null }

export const reais = (value: number | string) => `R$ ${(Number(value) || 0).toFixed(2).replace('.', ',')}`;
const CARD = new Set(['CARTAO_ENTREGA', 'CREDITO', 'DEBITO']);

/** O que fazer na porta: cobrar ou não, como, e quanto levar de troco. */
export function chargeText(d: Charge): { collect: boolean; title: string; detail: string | null } {
  if (d.paid) return { collect: false, title: 'Já está pago', detail: 'Não cobrar do cliente.' };
  if (d.payment === 'DINHEIRO') {
    const change = Number(d.change_for) - Number(d.total);
    return { collect: true, title: `Cobrar ${reais(d.total)} em dinheiro`, detail: change > 0 ? `Troco para ${reais(d.change_for!)}: leve ${reais(change)}.` : 'Sem troco.' };
  }
  if (CARD.has(d.payment)) return { collect: true, title: `Cobrar ${reais(d.total)} no cartão`, detail: 'Leve a maquininha.' };
  return { collect: false, title: `${reais(d.total)} no PIX, sem confirmação`, detail: 'Pergunte à loja antes de sair.' };
}

/** Antes de sair com várias: quanto levar de troco no total e se precisa da maquininha. */
export function bagText(list: Charge[]): string | null {
  const change = list.reduce((sum, d) => sum + (!d.paid && d.payment === 'DINHEIRO' ? Math.max(0, Number(d.change_for) - Number(d.total)) : 0), 0);
  const parts = [...(change > 0 ? [`${reais(change)} de troco`] : []), ...(list.some((d) => !d.paid && CARD.has(d.payment)) ? ['a maquininha'] : [])];
  return parts.length ? `Leve ${parts.join(' e ')}.` : null;
}

export interface DoneDelivery { id: string; order_number: number; customer: string; neighborhood: string; at: string | null; total: number | string; payment: string; online: boolean }
/** Prestação de contas: o que foi recebido na rua por este celular. Pago pelo site não conta. */
export function dayTotals(done: DoneDelivery[]): { count: number; cash: number; card: number } {
  const sum = (test: (d: DoneDelivery) => boolean) => done.filter((d) => !d.online && test(d)).reduce((total, d) => total + Number(d.total), 0);
  return { count: done.length, cash: sum((d) => d.payment === 'DINHEIRO'), card: sum((d) => CARD.has(d.payment)) };
}

export const phoneLinks = (phone: string | null | undefined, number: number) => {
  const digits = String(phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (digits.length < 10) return null;
  return { call: `tel:+55${digits}`, whats: `https://wa.me/55${digits}?text=${encodeURIComponent(`Olá! Sou o entregador do Sanduba do Del e estou com o seu pedido ${number}.`)}` };
};
