import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PaymentLinkCard } from '../PaymentLinkNotices';
import { usePaymentLinks, type PaymentLink } from '../paymentLinks';

const link: PaymentLink = { id: 'p1', orderNumber: 42, name: 'Maria Silva', phone: '99900001234', total: 45, url: 'https://loja/#/pedido/p1', whatsapp: 'https://wa.me/5599900001234?text=oi' };
const text = (notice: 'SENDING' | 'SENT' | 'MANUAL') => renderToStaticMarkup(<PaymentLinkCard link={link} notice={notice} onClose={() => {}} />);

describe('aviso do link de pagamento depois de lançar', () => {
  it('só pede ação quando o link não saiu sozinho', () => {
    expect(text('SENDING')).toContain('Enviando o link');
    expect(text('SENT')).toContain('enviado no WhatsApp');
    for (const ok of [text('SENDING'), text('SENT')]) expect(ok).not.toContain('Mandar o link');
    expect(text('MANUAL')).toContain('Mandar o link');
    expect(text('MANUAL')).toContain(link.whatsapp);
    expect(text('MANUAL')).toContain('role="alert"');
  });

  it('sem link (dinheiro, maquininha, consumo no local): só conta que entrou', () => {
    const html = renderToStaticMarkup(<PaymentLinkCard link={{ ...link, note: 'Já foi para a cozinha.' }} notice="SENT" onClose={() => {}} />);
    expect(html).toContain('Já foi para a cozinha.');
    expect(html).not.toContain('ink de pagamento');
  });

  it('pedido alterado: avisa no canto, com o botão para contar ao cliente', () => {
    const html = renderToStaticMarkup(<PaymentLinkCard link={{ ...link, note: 'O cupom corrigido já foi para a impressora.', edited: true }} notice="SENT" onClose={() => {}} />);
    expect(html).toContain('Pedido #42 alterado');
    expect(html).toContain('Avisar no WhatsApp');
    expect(html).not.toContain('Mandar o link');
  });

  it('pedido sem WhatsApp: só dá para copiar o link, e ninguém é avisado', () => {
    const html = renderToStaticMarkup(<PaymentLinkCard link={{ ...link, phone: '' }} notice="MANUAL" onClose={() => {}} />);
    expect(html).toContain('Copiar o link');
    expect(html).not.toContain('wa.me');
    expect(renderToStaticMarkup(<PaymentLinkCard link={{ ...link, phone: '', note: 'ok', edited: true }} notice="SENT" onClose={() => {}} />)).not.toContain('Avisar no WhatsApp');
  });

  it('lançar (entrega ou mesa) volta para a Visão geral; alterar um pedido não troca de tela', () => {
    const { add, finish, remove } = usePaymentLinks.getState();
    const at = () => usePaymentLinks.getState().launched;
    const start = at();
    add({ ...link, edited: true }); expect(at()).toBe(start);
    add(link); expect(at()).toBe(start + 1);
    finish(); expect(at()).toBe(start + 2);
    remove('p1'); expect(at()).toBe(start + 2);
  });

  it('guarda um aviso por pedido, sem repetir', () => {
    const { add, remove } = usePaymentLinks.getState();
    add(link); add({ ...link, total: 50 }); add({ ...link, id: 'p2' });
    expect(usePaymentLinks.getState().links.map((l) => [l.id, l.total])).toEqual([['p1', 50], ['p2', 45]]);
    remove('p1'); remove('p2');
    expect(usePaymentLinks.getState().links).toEqual([]);
  });
});
