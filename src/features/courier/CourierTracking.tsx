import { ChevronLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Courier } from './courierApi';
import { CourierMap, type CourierInfo } from './CourierMap';
import { distanceText, minutesFor } from './courierMotion';

const clock = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Tela do cliente com o pedido na rua: mapa ao vivo, quilômetros até a casa e previsão. */
export function CourierTracking({ courier, street, orderNumber, onBack, backLabel, onFail }: { courier: Courier; street: string; orderNumber: number; onBack: () => void; backLabel: string; onFail: () => void }) {
  const [info, setInfo] = useState<CourierInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  const quiet = Math.max(0, Math.round((now - courier.seenAt) / 1000)), lost = quiet > 25;
  const left = info?.remaining ?? null, exact = left !== null && !info!.approximate;
  const here = exact && left < 25, near = exact && left < 260;
  const text = left === null ? null : distanceText(left);
  return (
    <>
      <div className="cm-stage">
        <CourierMap position={courier.position} home={courier.dest} streetHint={street} onInfo={setInfo} onFail={onFail} />
        <div className="cm-top">
          <button type="button" onClick={onBack} aria-label={backLabel} className="cm-round"><ChevronLeft className="sd-ic" /></button>
          <span className={`cm-live ${lost ? 'is-off' : ''}`}><i aria-hidden="true" />{lost ? `Sem sinal há ${quiet < 90 ? `${quiet} s` : `${Math.round(quiet / 60)} min`}` : 'Ao vivo'}</span>
          <span className="cm-order">Pedido {orderNumber}</span>
        </div>
      </div>
      <div className="cm-info">
        <h1 role="status">{here ? 'Chegou! Pode ir ao portão' : near && !lost ? 'Está quase na sua porta' : 'Seu pedido está a caminho'}</h1>
        {text && !here && (
          <div className="cm-nums">
            <p className="cm-km">{text.value}<small>{text.unit}</small><em>{exact ? 'até você' : 'até a sua rua, mais ou menos'}</em></p>
            <p className="cm-eta">Chega em<b>{exact ? '' : 'cerca de '}{minutesFor(left!)} min</b>por volta das {clock(now + (left! / 6.6) * 1000)}</p>
          </div>
        )}
        <p className="cm-who"><span aria-hidden="true">{(courier.driver || 'E').charAt(0).toUpperCase()}</span><span><b>{courier.driver || 'Seu entregador'}</b>{here ? 'Esperando você' : info?.street ? `Passando ${/^(beco|largo)/i.test(info.street) ? 'no' : 'na'} ${info.street}` : 'A caminho'}</span></p>
      </div>
    </>
  );
}
