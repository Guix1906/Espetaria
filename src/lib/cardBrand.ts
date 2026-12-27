/**
 * Bandeira do cartão. No pagamento online quem informa é o Mercado Pago (audit_logs PAGAMENTO_ONLINE_DETALHE, gravado pela
 * Edge Function pagamento-online); na maquininha, quem está no caixa escolhe e ela fica na observação do pagamento ("Bandeira: Visa").
 */
export const CARD_BRANDS = { VISA: 'Visa', MASTERCARD: 'Mastercard', ELO: 'Elo', HIPERCARD: 'Hipercard', AMEX: 'Amex' } as const;
export type CardBrand = keyof typeof CARD_BRANDS;

export const isCardMethod = (method: string) => ['CREDITO', 'DEBITO', 'CARTAO_ENTREGA', 'CARTAO_ONLINE'].includes(method);

export const brandNote = (brand: CardBrand) => `Bandeira: ${CARD_BRANDS[brand]}`;

export function brandFromNotes(notes: string | null | undefined): CardBrand | null {
  const name = /Bandeira: ([A-Za-z]+)/.exec(notes ?? '')?.[1]?.toLowerCase();
  return (Object.keys(CARD_BRANDS) as CardBrand[]).find((b) => CARD_BRANDS[b].toLowerCase() === name) ?? null;
}
