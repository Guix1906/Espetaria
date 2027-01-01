import { create } from 'zustand';

/** Pedido lançado no painel com PIX ou cartão pelo link: a janela fecha e o aviso do canto acompanha o envio. */
export interface PaymentLink { id: string; orderNumber: number; name: string; phone: string; total: number; /** Página do pedido, onde o cliente paga. */ url: string; /** Conversa com a mensagem pronta, para mandar à mão. */ whatsapp: string }

interface PaymentLinksState { links: PaymentLink[]; add: (link: PaymentLink) => void; remove: (id: string) => void }
export const usePaymentLinks = create<PaymentLinksState>((set) => ({
  links: [],
  add: (link) => set((s) => ({ links: [...s.links.filter((l) => l.id !== link.id), link] })),
  remove: (id) => set((s) => ({ links: s.links.filter((l) => l.id !== id) })),
}));
