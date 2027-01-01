import { create } from 'zustand';

/** Pedido lançado no painel: a janela fecha na hora e o aviso do canto diz o que aconteceu (e, com link, acompanha o envio). */
export interface PaymentLink { id: string; orderNumber: number; name: string; phone: string; total: number; /** Página do pedido, onde o cliente paga. */ url: string; /** Conversa com a mensagem pronta, para mandar à mão. */ whatsapp: string;
  /** Sem link de pagamento: o que dizer no aviso. */ note?: string }

interface PaymentLinksState { links: PaymentLink[]; add: (link: PaymentLink) => void; remove: (id: string) => void }
export const usePaymentLinks = create<PaymentLinksState>((set) => ({
  links: [],
  add: (link) => set((s) => ({ links: [...s.links.filter((l) => l.id !== link.id), link] })),
  remove: (id) => set((s) => ({ links: s.links.filter((l) => l.id !== id) })),
}));
