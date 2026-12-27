import { CircleDollarSign, CreditCard, Wallet } from 'lucide-react';

const FRAME = 'inline-flex h-7 w-11 shrink-0 items-center justify-center overflow-hidden rounded border border-line bg-white';

/** Bandeiras desenhadas aqui mesmo (sem baixar imagem): o nome vai sempre escrito ao lado. */
function BrandBadge({ brand }: { brand: string }) {
  switch (brand) {
    case 'Visa':
      return <span className={`${FRAME} text-[13px] font-black italic tracking-tight`} style={{ color: '#1A1F71' }}>VISA</span>;
    case 'Mastercard':
      return <span className={FRAME}><svg viewBox="0 0 32 20" className="h-5 w-8"><circle cx="12" cy="10" r="8" fill="#EB001B" /><circle cx="20" cy="10" r="8" fill="#F79E1B" /><path d="M16 3.1a8 8 0 0 1 0 13.8a8 8 0 0 1 0-13.8z" fill="#FF5F00" /></svg></span>;
    case 'Elo':
      return <span className={`${FRAME} !bg-black text-[13px] font-black text-white`}>elo</span>;
    case 'Hipercard':
      return <span className={`${FRAME} text-[11px] font-black italic text-white`} style={{ background: '#B3131B' }}>Hiper</span>;
    case 'Amex':
      return <span className={`${FRAME} text-[10px] font-black text-white`} style={{ background: '#2E77BC' }}>AMEX</span>;
    default:
      return <span className={FRAME}><CreditCard className="h-4 w-4 text-ink-secondary" /></span>;
  }
}

/** Ícone da forma de pagamento: losango do PIX, cifrão do dinheiro ou a bandeira do cartão. */
export function PaymentIcon({ method, brand }: { method: string; brand?: string | null }) {
  return (
    <span aria-hidden="true" className="inline-flex">
      {method === 'PIX' ? (
        <span className={FRAME}>
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="#32BCAD" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
            <path d="M12 2.5 21.5 12 12 21.5 2.5 12z" /><path d="M6.5 8h1.8L12 11.7 15.7 8h1.8M6.5 16h1.8l3.7-3.7 3.7 3.7h1.8" />
          </svg>
        </span>
      ) : method === 'DINHEIRO' ? <span className={`${FRAME} !border-emerald-200 !bg-emerald-50 text-emerald-700`}><CircleDollarSign className="h-5 w-5" /></span>
        : ['CREDITO', 'DEBITO', 'CARTAO_ENTREGA', 'CARTAO_ONLINE'].includes(method) ? <BrandBadge brand={brand ?? ''} />
          : <span className={FRAME}><Wallet className="h-4 w-4 text-ink-secondary" /></span>}
    </span>
  );
}
