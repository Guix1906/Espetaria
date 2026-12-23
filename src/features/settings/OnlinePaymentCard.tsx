import { useCallback, useEffect, useState } from 'react';
import { CreditCard, RefreshCw } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useSettingsStore } from '../../stores/useSettingsStore';

interface MpStatus { configured?: boolean; database?: boolean; valid?: boolean; account?: string | null; test?: boolean; failed?: boolean }

/** Frase de situação da chave do Mercado Pago. */
export function mpStatusText(s: MpStatus | null): { ok: boolean; text: string } {
  if (!s) return { ok: false, text: 'Conferindo a chave do Mercado Pago...' };
  if (s.failed) return { ok: false, text: 'Não foi possível conferir a chave agora. Tente de novo.' };
  if (!s.configured) return { ok: false, text: 'Falta cadastrar a chave do Mercado Pago: abra o arquivo ATIVAR-PAGAMENTO-SANDUBA.bat no computador.' };
  if (s.database === false) return { ok: false, text: 'Falta atualizar o banco de dados (arquivo 001_pagamento_online.sql). Sem isso o pedido pago não seria liberado.' };
  if (!s.valid) return { ok: false, text: 'O Mercado Pago recusou a chave cadastrada. Rode de novo o ATIVAR-PAGAMENTO-SANDUBA.bat com a chave certa.' };
  if (s.test) return { ok: true, text: `Chave de TESTE funcionando${s.account ? ` (conta ${s.account})` : ''}. Os pagamentos não são de verdade.` };
  return { ok: true, text: `Chave funcionando${s.account ? `. O dinheiro cai na conta ${s.account}` : ''}.` };
}

/** Sanduba do Del: PIX e cartão pagos antes; o pedido só vai para o preparo depois de confirmado. */
export function OnlinePaymentCard() {
  const { settings, updateSettings } = useSettingsStore();
  const [status, setStatus] = useState<MpStatus | null>(null);
  const enabled = !!settings.pix_auto_enabled;
  const load = useCallback(async () => {
    setStatus(null);
    if (!isSupabaseConfigured) { setStatus({ configured: false }); return; }
    const { data, error } = await supabase.functions.invoke('pagamento-online?action=status', { body: {} });
    setStatus(error || !data ? { failed: true } : (data as MpStatus));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const { ok, text } = mpStatusText(status);

  return (
    <div className="surface-card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="icon-tile"><CreditCard className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <h3 className="text-base font-bold text-ink">Pagamento online no delivery (Mercado Pago)</h3>
            <p className="text-sm text-ink-muted">PIX e cartão são pagos na hora do pedido, que só vai para o preparo depois que o Mercado Pago confirma. Dinheiro e cartão na maquininha continuam sendo pagos na entrega.</p>
          </div>
        </div>
      </div>
      {/* Botão grande: a caixinha pequena no canto passava despercebida (20/12) */}
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 ${enabled ? 'border-emerald-300 bg-emerald-50' : 'border-line bg-surface-muted'}`}>
        <p className="text-[15px] font-semibold text-ink">{enabled ? 'Pagamento online LIGADO' : 'Pagamento online desligado'}</p>
        <button
          type="button"
          className={`${enabled ? 'btn-secondary' : 'btn-primary'} min-h-[44px] px-4`}
          disabled={!enabled && !ok}
          title={!enabled && !ok ? 'A chave do Mercado Pago precisa estar funcionando para ligar' : undefined}
          onClick={() => {
            if (enabled && !window.confirm('Desligar o pagamento online? O cardápio volta ao PIX comum, conferido por vocês, e o cartão fica só na maquininha.')) return;
            updateSettings({ pix_auto_enabled: !enabled });
          }}
        >
          {enabled ? 'Desligar' : 'Ligar pagamento online'}
        </button>
      </div>
      <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md p-3 text-sm ${ok ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`} role="status">
        <p className="min-w-0 flex-1">{text}{enabled && status && !ok ? ' Enquanto isso, o cliente não consegue pagar: desligue aqui se precisar vender agora.' : ''}</p>
        <button type="button" className="btn-secondary min-h-[44px]" onClick={() => void load()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Conferir</button>
      </div>
      <p className="text-sm text-ink-muted">Pedido sem pagamento em 30 minutos é cancelado sozinho e os itens voltam ao estoque. Com isto desligado, o cardápio volta ao PIX comum e ao cartão na maquininha.</p>
    </div>
  );
}
