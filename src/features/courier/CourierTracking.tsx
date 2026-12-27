import { ChevronLeft } from 'lucide-react';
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
  return (
    <>
      <div className="cm-stage">
        <CourierMap position={position} home={courier?.dest ?? null} atShop={!position && (courier?.state ?? 'NONE') === 'NONE'} streetHint={street} onInfo={setInfo} onFail={onFail} />
        <div className="cm-top">
          <button type="button" onClick={onBack} aria-label={backLabel} className="cm-round"><ChevronLeft className="sd-ic" /></button>
          {position && <span className={`cm-live ${lost ? 'is-off' : ''}`}><i aria-hidden="true" />{lost ? `Sem sinal há ${quiet < 90 ? `${quiet} s` : `${Math.round(quiet / 60)} min`}` : 'Ao vivo'}</span>}
          <span className="cm-order">Pedido {orderNumber}</span>
        </div>
      </div>
      {children}
      {!position ? (
        <div className="cm-info">
          <h1 role="status">{courier?.state === 'DONE' ? 'O entregador já passou no seu endereço' : 'Seu pedido saiu para entrega'}</h1>
          <p className="cm-hint">{courier?.state === 'DONE' ? 'Se não recebeu, fale com a loja.'
            : courier?.state === 'WAITING' ? queueText(driver, courier.before)
            : 'Saindo da loja. A moto anda no mapa assim que o entregador ligar a localização.'}</p>
          {info && !text && courier?.state !== 'DONE' && <p className="cm-hint cm-ask">Marque sua casa no mapa, logo abaixo, para ver o ponto da entrega e os km.</p>}
          {courier?.state !== 'DONE' && (
            <div className="cm-nums">
              {text && (courier?.state ?? 'NONE') === 'NONE' && <p className="cm-km">{text.value}<small>{text.unit}</small><em>{exact ? 'da loja até você' : 'da loja até a sua rua, mais ou menos'}</em></p>}
              <p className={`cm-eta ${text ? '' : 'cm-eta-store'}`}>Chega entre<b>{eta}</b></p>
            </div>
          )}
        </div>
      ) : <div className="cm-info">
        <h1 role="status">{here ? 'Chegou! Pode ir ao portão' : near && !lost ? 'Está quase na sua porta' : 'Seu pedido está a caminho'}</h1>
        {!text && <p className="cm-hint cm-ask">Marque sua casa no mapa, logo abaixo, para ver o ponto da entrega e os km.</p>}
        {text && !here && (
          <div className="cm-nums">
            <p className="cm-km">{text.value}<small>{text.unit}</small><em>{exact ? 'até você' : 'até a sua rua, mais ou menos'}</em></p>
            <p className="cm-eta">Chega em<b>{exact ? '' : 'cerca de '}{minutesFor(left!)} min</b>por volta das {clock(now + (left! / 6.6) * 1000)}</p>
          </div>
        )}
        <p className="cm-who"><span aria-hidden="true">{(driver || 'E').charAt(0).toUpperCase()}</span><span><b>{driver || 'Seu entregador'}</b>{here ? 'Esperando você' : info?.street ? `Passando ${/^(beco|largo)/i.test(info.street) ? 'no' : 'na'} ${info.street}` : 'A caminho'}</span></p>
      </div>}
    </>
  );
}
