import { Check, MapPinned, MessageCircle, Phone, ShoppingBag } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { DriverDelivery } from './courierApi';
import { chargeText, dayTotals, type DoneDelivery, phoneLinks, reais } from './driverMoney';
import { directionsUrl } from './place';

/** Cobrar ou não, em destaque: é a dúvida de quem está na porta. */
export function ChargeTag({ d }: { d: DriverDelivery }) {
  if (d.payment == null || d.total == null) return null;
  const { collect, title, detail } = chargeText({ total: d.total, payment: d.payment, paid: !!d.paid, change_for: d.change_for ?? null });
  return <p className={`cm-charge ${collect ? 'is-due' : ''}`}><b>{title}</b>{detail && <span>{detail}</span>}</p>;
}

export function BagItems({ d }: { d: DriverDelivery }) {
  const items = d.items ?? [];
  if (!items.length) return null;
  const count = items.reduce((sum, i) => sum + i.q, 0);
  return (
    <details className="cm-bag">
      <summary><ShoppingBag aria-hidden="true" />{count === 1 ? '1 item na sacola' : `${count} itens na sacola`}</summary>
      <ul>{items.map((i, n) => <li key={n}>{i.q}x {i.n}</li>)}</ul>
    </details>
  );
}

/** Caminho, ligação e mensagem: um toque cada. */
export function DeliveryActions({ d }: { d: DriverDelivery }) {
  const links = phoneLinks(d.phone, d.order_number);
  const dest = d.dest_lat != null && d.dest_lng != null ? { lat: d.dest_lat, lng: d.dest_lng } : null;
  return (
    <div className="cm-acts">
      <a href={directionsUrl({ dest, street: d.street, number: d.number, neighborhood: d.neighborhood })} target="_blank" rel="noreferrer"><MapPinned aria-hidden="true" />Caminho</a>
      {links && <a href={links.call}><Phone aria-hidden="true" />Ligar</a>}
      {links && <a href={links.whats} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp</a>}
    </div>
  );
}

export type GpsReady = 'ask' | 'asking' | 'ok' | 'blocked' | 'failed';
/** Localização conferida ANTES de sair: descobrir na rua que está bloqueada é tarde. */
export function useGpsReady(skip: boolean) {
  const [state, setState] = useState<GpsReady>(skip ? 'ok' : 'ask');
  useEffect(() => {
    if (skip || !navigator.permissions?.query) return;
    let status: PermissionStatus | null = null, alive = true;
    const read = () => { if (status && alive) setState((now) => (status!.state === 'granted' ? 'ok' : status!.state === 'denied' ? 'blocked' : now === 'asking' ? now : 'ask')); };
    navigator.permissions.query({ name: 'geolocation' }).then((s) => { status = s; read(); s.addEventListener('change', read); }).catch(() => undefined);
    return () => { alive = false; status?.removeEventListener('change', read); };
  }, [skip]);
  const ask = useCallback(() => {
    if (!('geolocation' in navigator)) { setState('failed'); return; }
    setState('asking');
    navigator.geolocation.getCurrentPosition(() => setState('ok'), (e) => setState(e.code === 1 ? 'blocked' : 'failed'), { enableHighAccuracy: true, timeout: 20000 });
  }, []);
  return { state, ask };
}

const GPS_TEXT: Record<GpsReady, string> = {
  ask: 'O cliente te vê no mapa enquanto você leva o pedido dele.', asking: 'Procurando você...', ok: 'Funcionando.',
  blocked: 'Está bloqueada. Abra as configurações do navegador, permita a localização para este site e recarregue.', failed: 'Não achei o sinal. Ligue o GPS do celular e tente de novo.',
};
export function GpsStep({ state, ask }: { state: GpsReady; ask: () => void }) {
  return (
    <div className="cm-step">
      <span className={`cm-dot ${state === 'ok' ? 'is-ok' : ''}`} aria-hidden="true">{state === 'ok' ? <Check /> : '2'}</span>
      <div><b>Localização</b><p role="status">{GPS_TEXT[state]}</p>{(state === 'ask' || state === 'failed') && <button type="button" className="sd-ghost mt-2" onClick={ask}>Permitir localização</button>}</div>
    </div>
  );
}

const hour = (at: string | null) => (at ? new Date(at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : '');
const PAID_WITH: Record<string, string> = { DINHEIRO: 'dinheiro', CARTAO_ENTREGA: 'cartão', CREDITO: 'cartão', DEBITO: 'cartão', PIX: 'PIX' };
/** Entregas deste celular hoje e o que ele tem para acertar com a loja. */
export function DoneTab({ done }: { done: DoneDelivery[] | null }) {
  if (!done) return <p className="cm-empty" role="status">Carregando...</p>;
  const totals = dayTotals(done);
  return (
    <>
      <dl className="cm-tiles">
        <div><dt>Entregas hoje</dt><dd>{totals.count}</dd></div>
        <div><dt>Dinheiro para acertar</dt><dd className="cm-range">{reais(totals.cash)}</dd></div>
      </dl>
      {totals.card > 0 && <p className="cm-hint">No cartão: {reais(totals.card)}.</p>}
      {!done.length && <p className="cm-empty">Nenhuma entrega feita ainda. Elas aparecem aqui conforme você termina.</p>}
      <ul>
        {done.map((d) => (
          <li key={d.id} className="cm-done"><div><b>Pedido {d.order_number}, {d.customer}</b><span>{d.neighborhood}</span></div><div><b>{hour(d.at)}</b><span>{d.online ? 'pago pelo site' : `${reais(d.total)} ${PAID_WITH[d.payment] ?? ''}`}</span></div></li>
        ))}
      </ul>
    </>
  );
}

const HELP: [string, string][] = [
  ['Pedido novo', 'Assim que o cliente pede, ele aparece em Entregas, em "Em preparo", e o celular avisa. Deixe esta página aberta para ouvir.'],
  ['Pedido pronto', 'Quando a loja libera, ele sobe para "Prontas para sair", já marcado.'],
  ['Hora de sair', 'Confira a sacola e toque em "Sair". Pode levar vários de uma vez: a ordem começa pela casa mais perto.'],
  ['Siga a rota', 'O mapa abre com o caminho pelas ruas e avisa a próxima virada. Se você entrar em outra rua, ele refaz o caminho sozinho.'],
  ['O cliente te vê','A partir daí, a sua moto anda no mapa do celular do cliente. Cada um só vê na vez dele.'],
  ['Tela acesa', 'Deixe esta página aberta e a tela ligada. Se apagar ou abrir outro aplicativo, a moto para no mapa e volta quando você voltar.'],
  ['Terminou', 'Ao sair da porta, a próxima entrega entra sozinha. Se não trocar, toque em "Entreguei". Quem fecha a venda é a loja.'],
];
export function HelpTab() {
  return <ol className="cm-help">{HELP.map(([title, text], i) => <li key={title}><span className="cm-dot" aria-hidden="true">{i + 1}</span><div><b>{title}</b><p>{text}</p></div></li>)}</ol>;
}
