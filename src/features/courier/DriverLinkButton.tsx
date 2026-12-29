import { Copy, RefreshCw, Smartphone, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { publicAppUrl } from '../../lib/publicUrl';
import { supabase } from '../../lib/supabase';
import { useAuthStore } from '../../stores/useAuthStore';
import { PixQrCode } from '../pix/PixQrCode';

/** Painel → Delivery: link que o motoboy abre no celular para aparecer no mapa do cliente. */
export function DriverLinkButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn-secondary min-h-[44px] px-4"><Smartphone className="h-4 w-4" aria-hidden="true" />Link do motoboy</button>
      {open && <DriverLinkDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function DriverLinkDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { notify } = useFeedback();
  const confirm = useConfirm();
  const canRenew = useAuthStore((s) => ['MASTER', 'GERENTE'].includes(s.currentProfile.role));
  const load = async (renew: boolean) => {
    const { data, error: problem } = await supabase.rpc('get_driver_link', { p_renew: renew });
    if (problem) { setError('Não foi possível abrir o link agora. Tente de novo.'); return; }
    setError(null); setToken(String(data));
    if (renew) notify('Link trocado. O antigo não funciona mais.', 'success');
  };
  useEffect(() => { void load(false); }, []);
  const link = token && `${publicAppUrl()}/#/entregador/${token}`;
  const renew = async () => { if (await confirm({ title: 'Trocar o link do motoboy?', message: 'O link antigo para de funcionar na hora. Use quando um motoboy sair da equipe.', confirmText: 'Trocar link' })) void load(true); };
  return (
    <Dialog label="Link do motoboy" onClose={onClose}>
      <div className="dialog-panel w-full max-w-md p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-semibold text-ink">Link do motoboy</h2>
          <button type="button" onClick={onClose} aria-label="Fechar" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-line text-ink"><X className="h-5 w-5" /></button>
        </div>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[15px] text-ink-secondary">
          <li>O motoboy lê este QR Code com o celular dele (só na primeira vez) e toca em "Instalar no celular" para deixar na tela inicial.</li>
          <li>Os pedidos prontos já aparecem marcados. Ao sair, ele toca uma vez em "Sair" e permite a localização.</li>
          <li>Cada cliente vê a moto na vez dele. A entrega troca sozinha quando ele sai da porta da casa marcada.</li>
        </ol>
        {error && <p role="alert" className="mt-4 rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {link && (
          <>
            <div className="mt-4" aria-label="QR Code do motoboy"><PixQrCode payload={link} size={220} /></div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn-primary min-h-[44px] flex-1 px-4" onClick={() => { void navigator.clipboard.writeText(link).then(() => notify('Link copiado.', 'success'), () => notify('Não deu para copiar. Use o QR Code.', 'error')); }}><Copy className="h-4 w-4" aria-hidden="true" />Copiar link</button>
              {canRenew && <button type="button" className="btn-secondary min-h-[44px] px-4" onClick={() => void renew()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Trocar link</button>}
            </div>
            <a href={`${link}?teste=1`} target="_blank" rel="noreferrer" className="btn-secondary mt-2 min-h-[44px] w-full px-4">Testar sem motoboy</a>
            <p className="mt-2 text-sm text-ink-muted">Deixe a página do teste aberta. Quando você mandar o pedido para entrega, a moto sai sozinha da loja até a casa. Use só em pedido de teste.</p>
            <p className="mt-3 text-sm text-ink-muted">Quem tem este link vê o endereço das entregas prontas. Mande só para os motoboys.</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
