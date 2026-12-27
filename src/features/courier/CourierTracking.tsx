import { ChevronLeft, Package } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Courier } from './courierApi';
import { CourierMap, type CourierInfo } from './CourierMap';
import { distanceText, minutesFor } from './courierMotion';
import { queueText } from './courierTrip';

const clock = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Tela do cliente com o pedido na rua: mapa ao vivo, quilômetros até a casa e previsão. Sem a posição do motoboy, mostra o caminho e a previsão da loja. */
export function CourierTracking({ courier, eta, street, orderNumber, onBack, backLabel, onFail, children }: { /** Etapas do pedido, logo abaixo do mapa. */ children?: ReactNode; courier: Courier | null; /** Previsão da loja: "19:03 e 19:18". */ eta: string; street: string; orderNumber: number; onBack: () => void; backLabel: string; onFail: () => void }) {
  const [info, setInfo] = useState<CourierInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  const position = courier?.position ?? null, driver = courier?.driver || '';
  const quiet = position ? Math.max(0, Math.round((now - courier!.seenAt) / 1000)) : 0, lost = quiet > 25;
  const left = info?.remaining ?? null, exact = left !== null && !info!.approximate;
  const here = exact && left < 25, near = exact && left < 260;
  const text = left === null ? null : distanceText(left);
  const state = courier?.state ?? 'NONE', visited = !position && state === 'DONE', queued = !position && state === 'WAITING';
  const title = position
    ? here ? 'Chegou! Pode ir ao portão' : near && !lost ? 'Quase na sua porta' : 'Pedido a caminho'
    : visited ? 'Já passou no seu endereço' : 'Saiu para entrega';
  const place = info?.street ? `Passando ${/^(beco|largo)/i.test(info.street) ? 'no' : 'na'} ${info.street}` : 'A caminho';
  const line = position ? (here ? 'Esperando você' : place)
    : visited ? 'Se não recebeu, fale com a loja.'
    : queued ? queueText(driver, courier!.before)
    : 'Saindo da loja agora';
  // Na fila a distância não é a dele ainda: mostra só o horário da loja
  const showKm = !!text && !here && !visited && !queued;
  return (
    <>
      <div className="cm-stage">
        <CourierMap position={position} seenAt={courier?.seenAt} home={courier?.dest ?? null} atShop={!position && (courier?.state ?? 'NONE') === 'NONE'} streetHint={street} onInfo={setInfo} onFail={onFail} />
        <div className="cm-top">
          <button type="button" onClick={onBack} aria-label={backLabel} className="cm-round"><ChevronLeft className="sd-ic" /></button>
          {position && <span className={`cm-live ${lost ? 'is-off' : ''}`}><i aria-hidden="true" />{lost ? `Sem sinal há ${quiet < 90 ? `${quiet} s` : `${Math.round(quiet / 60)} min`}` : 'Ao vivo'}</span>}
          <span className="cm-order">Pedido {orderNumber}</span>
        </div>
      </div>
      <div className="cm-panel">
        <div className="cm-title">
          <span className="cm-face" aria-hidden="true">{driver ? driver.charAt(0).toUpperCase() : <Package />}</span>
          <div><h1 role="status">{title}</h1><p>{driver && !queued && <b>{driver} · </b>}{line}</p></div>
        </div>
        {!visited && !here && (
          <dl className="cm-tiles">
            {showKm && <div><dt>{position ? 'Falta' : 'Distância'}</dt><dd>{text!.value} <small>{text!.unit}</small></dd><dd className="cm-sub">{exact ? (position ? 'até a sua casa' : 'da loja até você') : 'até a sua rua, mais ou menos'}</dd></div>}
            {position && text
              ? <div><dt>Chega em</dt><dd>{exact ? '' : '~'}{minutesFor(left!)} <small>min</small></dd><dd className="cm-sub">por volta das {clock(now + (left! / 6.6) * 1000)}</dd></div>
              : <div><dt>Chega entre</dt><dd className="cm-range">{eta.replace(' e ', ' – ')}</dd><dd className="cm-sub">previsão da loja</dd></div>}
          </dl>
        )}
        {info && !text && !visited && !queued && <p className="cm-ask">Marque sua casa no mapa, logo abaixo, para ver o ponto da entrega e os km.</p>}
        {children}
      </div>
    </>
  );
}
