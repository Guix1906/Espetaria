import { AlertTriangle, Check, CheckCircle2, Copy, Loader2, MessageCircle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatBRL } from '../../lib/formatters';
import { usePaymentLinks, type PaymentLink } from './paymentLinks';
import { maskPhoneInput } from './staffOrder';
import { useLinkNotice, type LinkNotice } from './useLinkNotice';

/** Deu certo: some sozinho. Não saiu: fica até alguém resolver, senão o cliente nunca recebe o link. */
const SENT_MS = 6000;
/** Pedido alterado: tempo para a operadora tocar em "Avisar no WhatsApp". */
const EDITED_MS = 15000;

export function PaymentLinkCard({ link, notice, onClose }: { link: PaymentLink; notice: LinkNotice; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const first = link.name.trim().split(/\s+/)[0] ?? '';
  const manual = notice === 'MANUAL';
  const Icon = notice === 'SENT' ? CheckCircle2 : manual ? AlertTriangle : Loader2;
  return (
    <div role={manual ? 'alert' : 'status'} className={`pointer-events-auto rounded-lg border bg-surface p-3 shadow-floating ${manual ? 'border-amber-400' : 'border-line'}`}>
      <div className="flex items-start gap-2.5">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${notice === 'SENT' ? 'text-emerald-700' : manual ? 'text-amber-700' : 'animate-spin text-ink-muted'}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-snug text-ink">Pedido #{link.orderNumber}{link.edited ? ' alterado' : ''} · {first} · {formatBRL(link.total)}</p>
          <p className="text-sm leading-snug text-ink-secondary">{link.note ?? (notice === 'SENT' ? `Link de pagamento enviado no WhatsApp ${maskPhoneInput(link.phone)}.` : manual ? (link.phone ? 'O link de pagamento não saiu sozinho. Mande pelo botão.' : 'Pedido sem WhatsApp: copie o link de pagamento e mande ao cliente.') : 'Enviando o link de pagamento...')}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={`Fechar o aviso do pedido ${link.orderNumber}`} className="-mr-1 -mt-1 flex h-9 !min-h-0 w-9 !min-w-0 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-muted"><X className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      {link.edited && link.phone && <a href={link.whatsapp} target="_blank" rel="noreferrer" onClick={onClose} className="btn-secondary mt-2.5 min-h-[44px] w-full px-3"><MessageCircle className="h-4 w-4" aria-hidden="true" />Avisar no WhatsApp</a>}
      {manual && (
        <div className="mt-2.5 flex gap-2">
          {link.phone && <a href={link.whatsapp} target="_blank" rel="noreferrer" className="btn-primary min-h-[44px] flex-1 px-3"><MessageCircle className="h-4 w-4" aria-hidden="true" />Mandar o link</a>}
          <button type="button" className={`min-h-[44px] px-3 ${link.phone ? 'btn-secondary' : 'btn-primary flex-1'}`} onClick={() => { void navigator.clipboard?.writeText(link.url).then(() => setCopied(true)); }}>
            {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? 'Copiado' : link.phone ? 'Copiar' : 'Copiar o link'}</button>
        </div>
      )}
    </div>
  );
}

function Watched({ link }: { link: PaymentLink }) {
  const watched = useLinkNotice(link.note || !link.phone ? null : link.id);
  const notice: LinkNotice = link.note ? 'SENT' : link.phone ? watched : 'MANUAL';
  const close = () => usePaymentLinks.getState().remove(link.id);
  useEffect(() => {
    if (notice !== 'SENT') return undefined;
    const timer = window.setTimeout(close, link.edited ? EDITED_MS : SENT_MS);
    return () => window.clearTimeout(timer);
  }, [notice]); // eslint-disable-line react-hooks/exhaustive-deps
  return <PaymentLinkCard link={link} notice={notice} onClose={close} />;
}

/** Avisos dos pedidos lançados, no canto da tela (Sanduba, 01/01, pedido do dono: a janela não fica aberta depois de lançar). */
export function PaymentLinkNotices({ onLaunched }: { /** Lançou um pedido: volta para a Visão geral. */ onLaunched: () => void }) {
  const links = usePaymentLinks((s) => s.links);
  const launched = useRef(onLaunched);
  launched.current = onLaunched;
  useEffect(() => usePaymentLinks.subscribe((now, before) => { if (now.launched !== before.launched) launched.current(); }), []);
  if (!links.length) return null;
  return <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 space-y-2 sm:left-auto sm:w-[380px]">{links.map((link) => <Watched key={link.id} link={link} />)}</div>;
}
