import { create } from 'zustand';

/** Pedido lançado no painel: a janela fecha na hora e o aviso do canto diz o que aconteceu (e, com link, acompanha o envio). */
export interface PaymentLink { id: string; orderNumber: number; name: string; phone: string; total: number; /** Página do pedido, onde o cliente paga. */ url: string; /** Conversa com a mensagem pronta, para mandar à mão. */ whatsapp: string;
  /** Sem link de pagamento: o que dizer no aviso. */ note?: string;
  /** Pedido alterado: o cliente não é avisado sozinho, então o aviso do canto leva o botão do WhatsApp. */ edited?: boolean }

interface PaymentLinksState { links: PaymentLink[]; /** Sobe a cada lançamento: a tela volta para a Visão geral. */ launched: number; add: (link: PaymentLink) => void; /** Lançou numa mesa: volta também, sem aviso no canto. */ finish: () => void; remove: (id: string) => void }
export const usePaymentLinks = create<PaymentLinksState>((set) => ({
  links: [],
  launched: 0,
  add: (link) => set((s) => ({ links: [...s.links.filter((l) => l.id !== link.id), link], launched: s.launched + (link.edited ? 0 : 1) })),
  finish: () => set((s) => ({ launched: s.launched + 1 })),
  remove: (id) => set((s) => ({ links: s.links.filter((l) => l.id !== id) })),
}));
