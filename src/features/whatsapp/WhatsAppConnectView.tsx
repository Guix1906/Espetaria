import { ExternalLink, MessageCircle, QrCode, RefreshCw, Unplug, Wifi } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useConfirm } from '../../components/ui/ConfirmDialog';
import { useFeedback } from '../../components/ui/FeedbackProvider';
import { PageHeader } from '../../components/ui/PageHeader';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useWhatsAppStatus, whatsAppAction, type WhatsAppStatus } from './useWhatsAppStatus';
import { formatPhone, HAS_TWO_NUMBERS, LINE_NAME, lineStatus, WHATSAPP_LINES, type WhatsAppLine } from './whatsappLines';

/** O WhatsApp troca o código a cada 20 s, mais ou menos: com 30 s a tela mostrava código vencido ("expirado"). */
const QR_REFRESH_MS = 8000;
const STATUS_WHILE_SCANNING_MS = 4000;

const NOTES: Record<string, string> = {
  SAME_NUMBER: 'O QR Code foi lido com o mesmo celular do número principal, então ele foi desconectado daqui: o cliente receberia tudo em dobro. Gere o código de novo e leia com o outro celular.',
  OTHER_STORE: 'O QR Code foi lido com o celular da Sabor da Carne, então ele foi desconectado daqui. Gere o código de novo e leia com o celular do Sanduba.',
};

interface QrAnswer { qr: string | null; pairingCode: string | null; missing?: boolean }

/** Liga o celular da loja ao sistema: é este WhatsApp que envia os avisos e atende pelo robô. */
export function WhatsAppConnectView({ embedded = false }: { embedded?: boolean }) {
  const [scanning, setScanning] = useState<Partial<Record<WhatsAppLine, boolean>>>({});
  const { status, refresh } = useWhatsAppStatus(true, scanning[1] || scanning[2] ? STATUS_WHILE_SCANNING_MS : 30000);
  const onScanning = useCallback((line: WhatsAppLine, on: boolean) => setScanning((now) => (!!now[line] === on ? now : { ...now, [line]: on })), []);

  return (
    <div className={embedded ? 'space-y-4' : 'page-layout'}>
      {!embedded && <PageHeader eyebrow="Atendimento" title="WhatsApp" description="Ligue o celular da loja ao sistema para enviar os avisos de pedido e atender pelo robô." icon={MessageCircle} />}

      {HAS_TWO_NUMBERS ? (
        <div className="space-y-3">
          {embedded && (
            <div>
              <h3 className="text-base font-semibold text-ink">Números do WhatsApp</h3>
              <p className="text-sm text-ink-muted">Os dois usam o mesmo robô e as mesmas mensagens. A resposta sai sempre pelo número em que o cliente escreveu.</p>
            </div>
          )}
          <div className="grid items-start gap-4 xl:grid-cols-2">
            {WHATSAPP_LINES.map((line) => <ConnectionCard key={line} line={line} status={lineStatus(status, line)} refresh={refresh} onScanning={onScanning} />)}
          </div>
        </div>
      ) : <ConnectionCard status={status} refresh={refresh} onScanning={onScanning} embedded={embedded} />}

      {!embedded && <section className="surface-card flex max-w-3xl flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-ink">Ler e responder conversas</h2>
          <p className="text-sm text-ink-muted">O WhatsApp Web abre em outra aba, porque o WhatsApp não permite que ele fique dentro de outro sistema. Lá você lê um QR Code próprio.</p>
        </div>
        <a href="https://web.whatsapp.com" target="_blank" rel="noreferrer" className="btn-secondary min-h-[44px]"><ExternalLink className="h-4 w-4" aria-hidden="true" />Abrir WhatsApp Web</a>
      </section>}
    </div>
  );
}

interface CardProps {
  /** Só no Sanduba: qual dos dois números. */
  line?: WhatsAppLine;
  status: (WhatsAppStatus & { note?: string | null; in_use?: boolean }) | null;
  refresh: () => Promise<void>;
  onScanning: (line: WhatsAppLine, on: boolean) => void;
  embedded?: boolean;
}

/** Um número: situação, QR Code, testar e desconectar. Nada aqui mexe no outro. */
function ConnectionCard({ line, status, refresh, onScanning, embedded = false }: CardProps) {
  const confirm = useConfirm();
  const { notify } = useFeedback();
  const [qr, setQr] = useState<{ image: string | null; pairingCode: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = !!status?.connected;
  const name = line ? LINE_NAME[line] : 'WhatsApp';
  // Sanduba sem ativar: sem a chave não existe QR Code, então diz o que falta em vez de oferecer o botão
  const notActivated = !connected && !!status?.error && /ainda não foi ativado/i.test(status.error);
  const notCreated = line === 2 && status?.state === 'none';
  // Nunca leram o código neste número: não é uma queda
  const waitingScan = line === 2 && !!status && !connected && !status.in_use && !status.note && status.state !== 'error';

  const requestQr = useCallback(async (create = false) => {
    setBusy(true);
    setError(null);
    const ask = () => whatsAppAction<QrAnswer>('connect', line ? { line, ...(create ? { create } : {}) } : undefined);
    try {
      // A D-API às vezes ainda está gerando o código: tenta de novo por alguns segundos
      let data = await ask();
      for (let i = 0; i < 4 && !data.qr && !data.pairingCode && !data.missing; i++) {
        await new Promise((r) => window.setTimeout(r, 2500));
        data = await ask();
      }
      if (line && !data.qr && !data.pairingCode) {
        setError('O código ainda não ficou pronto. Toque em Gerar QR Code de novo.');
        setQr(null);
      } else setQr({ image: data.qr, pairingCode: data.pairingCode });
      if (!data.qr) void refresh();
    } catch (err) {
      setQr(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [line, refresh]);

  const start = async () => {
    if (notCreated) {
      const ok = await confirm({
        title: 'Abrir a segunda conexão',
        message: 'A D-API cobra por número conectado (R$ 69,90 por mês cada, no plano de até 5 números). Ao continuar, a segunda conexão é aberta na sua conta da D-API e o QR Code aparece aqui.',
        confirmText: 'Abrir e gerar QR Code',
      });
      if (!ok) return;
    }
    await requestQr(notCreated);
    if (notCreated) await refresh();
  };

  // Celular leu o código: some o QR
  useEffect(() => { if (connected) { setQr(null); setError(null); } }, [connected]);
  // Leram com o celular errado: o código da tela já não vale
  useEffect(() => { if (status?.note) setQr(null); }, [status?.note]);

  const scanning = !!qr && !connected;
  useEffect(() => { onScanning(line ?? 1, scanning); }, [line, onScanning, scanning]);
  useEffect(() => {
    if (!scanning) return;
    const id = window.setInterval(() => void requestQr(), QR_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [scanning, requestQr]);

  const disconnect = async () => {
    const ok = await confirm({
      title: line ? `Desconectar o ${name.toLowerCase()}` : 'Desconectar WhatsApp',
      message: line
        ? 'Quem escrever neste número fica sem resposta do robô até você ler o QR Code de novo. O outro número continua funcionando normalmente.'
        : 'O celular sai da D-API: os clientes param de receber os avisos do pedido e o robô para de responder até você ler o QR Code de novo.',
      confirmText: 'Desconectar', variant: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await whatsAppAction('logout', line ? { line } : undefined);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await whatsAppAction<{ connected: boolean; repaired: boolean }>('test', { line });
      if (!result.connected) setError('O celular não está conectado. Leia o QR Code de novo.');
      else notify(result.repaired ? `${name}: conectado. O recebimento das mensagens foi religado agora.` : `${name}: conectado e recebendo as mensagens.`, 'success');
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`surface-card space-y-4 p-4 sm:p-5 ${embedded || line ? '' : 'max-w-3xl'}`} aria-live="polite" aria-label={line ? name : undefined}>
      {line ? <h4 className="text-base font-semibold text-ink">{name}</h4> : embedded && <h3 className="text-base font-semibold text-ink">Conexão do WhatsApp</h3>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${connected ? 'bg-emerald-600' : waitingScan ? 'bg-line-strong' : 'bg-rose-600'}`} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-base font-semibold text-ink">{!isSupabaseConfigured ? 'Modo demonstração' : !status ? 'Verificando...' : connected ? 'Conectado' : notActivated ? 'Ainda não ativado' : waitingScan ? 'Falta ler o QR Code' : 'Desconectado'}</p>
            {connected && status?.number && <p className="break-words font-mono text-sm text-ink-muted">{formatPhone(status.number)}{status.profileName ? ` · ${status.profileName}` : ''}</p>}
            {status?.instance && !notCreated && <p className="break-words text-[13px] text-ink-muted">Conexão pela D-API · sessão {status.instance}</p>}
          </div>
        </div>
        {connected && (
          <div className="flex flex-wrap gap-2">
            {line && <button type="button" className="btn-secondary min-h-[44px]" onClick={test} disabled={busy}><Wifi className="h-4 w-4" aria-hidden="true" />Testar</button>}
            <button type="button" className="btn-secondary min-h-[44px] text-rose-700" onClick={disconnect} disabled={busy}><Unplug className="h-4 w-4" aria-hidden="true" />Desconectar</button>
          </div>
        )}
      </div>

      {error && <p className="notice border-rose-200 bg-rose-50 text-rose-900" role="alert">{line ? '' : 'Não foi possível falar com o WhatsApp. '}{error}</p>}
      {!connected && status?.note && NOTES[status.note] && <p className="notice border-amber-200 bg-amber-50 text-amber-900" role="alert">{NOTES[status.note]}</p>}

      {!isSupabaseConfigured && <p className="text-sm text-ink-muted">Na demonstração não há servidor, então o QR Code não é gerado.</p>}

      {notActivated && <p className="notice border-amber-200 bg-amber-50 text-amber-900">{status?.error} Depois volte aqui para ler o QR Code.</p>}

      {isSupabaseConfigured && status && !connected && !notActivated && (
        <div className="grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)]">
          <div className="flex h-64 w-64 max-w-full items-center justify-center rounded-md border border-line bg-white">
            {qr?.image ? <img src={qr.image} alt={line ? `QR Code do ${name.toLowerCase()}` : 'QR Code para conectar o WhatsApp'} className="h-full w-full object-contain p-2" /> : (
              <button type="button" className="btn-primary min-h-[44px]" onClick={() => void start()} disabled={busy}><QrCode className="h-4 w-4" aria-hidden="true" />{busy ? 'Gerando...' : 'Gerar QR Code'}</button>
            )}
          </div>
          <div className="space-y-3 text-sm text-ink-secondary">
            <ol className="list-decimal space-y-2 pl-5">
              <li>{line ? `Abra o WhatsApp no celular ${line === 1 ? 'do número principal' : 'do segundo número'}.` : 'Abra o WhatsApp no celular da loja.'}</li>
              <li>Toque em Aparelhos conectados e depois em Conectar um aparelho.</li>
              <li>Aponte a câmera para o código {line ? 'desta caixa' : 'ao lado'}.</li>
            </ol>
            {line === 2
              ? <p className="text-[13px] text-ink-muted">Se este número ainda estiver no robô do Anota AI, desligue o de lá antes: senão os dois respondem ao mesmo cliente.</p>
              : <p className="text-[13px] text-ink-muted">O código vem da D-API. Só é preciso ler quando aparecer Desconectado; se já estiver conectado pelo painel da D-API, não leia de novo.</p>}
            {qr?.pairingCode && <p>Código de conexão: <span className="font-mono font-semibold text-ink">{qr.pairingCode}</span></p>}
            {qr?.image && <p className="flex items-center gap-1.5 text-[13px] text-ink-muted"><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />O código se renova sozinho.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
