import { LocateFixed, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createCityMap, type CityMapKit } from './cityMap';
import { SHOP, gap, toLatLng, toPoint, type LatLng } from './cityGraph';

/** Cliente marca a casa: o mapa anda por baixo do alfinete, que fica parado no meio. */
export function HousePicker({ initial, street, onClose, onConfirm }: {
  initial: LatLng | null; street: string; onClose: () => void;
  /** Devolve a mensagem de erro, ou nada quando deu certo. */
  onConfirm: (home: LatLng) => void | Promise<string | null | void>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const kit = useRef<CityMapKit | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [busy, setBusy] = useState<'locating' | 'saving' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const close = useRef(onClose); close.current = onClose;

  useEffect(() => {
    let alive = true;
    void createCityMap(box.current!, initial ?? SHOP, initial ? 17.3 : 14.6).then((made) => {
      if (!alive) { made.map.remove(); return; }
      kit.current = made;
      const middle = initial ? null : made.graph.street(street);
      if (middle) { const c = toLatLng(middle); made.map.jumpTo({ center: [c.lng, c.lat], zoom: 16.6 }); }
      made.map.on('movestart', () => setMoving(true));
      made.map.on('moveend', () => setMoving(false));
      setState('ready');
    }).catch(() => { if (alive) setState('failed'); });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { alive = false; kit.current?.map.remove(); kit.current = null; document.body.style.overflow = before; window.removeEventListener('keydown', onKey); };
  }, []);

  const locate = () => {
    if (!('geolocation' in navigator)) { setNote('Este aparelho não informa a localização. Arraste o mapa até a sua casa.'); return; }
    setBusy('locating'); setNote(null);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setBusy(null);
      const here = { lat: coords.latitude, lng: coords.longitude };
      if (gap(toPoint(here), [0, 0]) > 9000) { setNote('Você parece estar longe da cidade. Arraste o mapa até a casa da entrega.'); return; }
      kit.current?.map.easeTo({ center: [here.lng, here.lat], zoom: 17.6, duration: 900 });
      setNote(coords.accuracy > 60 ? 'A localização veio imprecisa. Confira e ajuste arrastando o mapa.' : 'Confira se o alfinete está na sua casa.');
    }, () => { setBusy(null); setNote('Não deu para usar a sua localização. Arraste o mapa até a sua casa.'); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  };
  const confirm = async () => {
    if (!kit.current) return;
    const { lng, lat } = kit.current.map.getCenter();
    setBusy('saving');
    const problem = await onConfirm({ lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 });
    if (problem) { setBusy(null); setNote(problem); }
  };

  return createPortal(
    <div className="menu-dark sdel cm-picker" role="dialog" aria-modal="true" aria-label="Marcar minha casa no mapa">
      <div className="cm-stage">
        <div ref={box} className="cm-map" />
        {state === 'loading' && <p className="cm-wait" role="status">Abrindo o mapa...</p>}
        {state === 'failed' && <p className="cm-wait" role="alert">O mapa não abriu agora. Você pode enviar o pedido sem marcar.</p>}
        {state === 'ready' && <div className={`cm-pin cm-home ${moving ? 'is-up' : ''}`} aria-hidden="true"><div><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3L2.500 11.200h3V20h5v-5.500h3V20h5v-8.800h3z" /></svg></div></div>}
        <div className="cm-top"><button type="button" onClick={onClose} aria-label="Fechar" className="cm-round"><X className="sd-ic" /></button><span className="cm-live">Arraste até a sua casa</span></div>
        {state === 'ready' && <button type="button" onClick={locate} disabled={busy !== null} className="cm-view"><LocateFixed aria-hidden="true" /><span>{busy === 'locating' ? 'Procurando...' : 'Estou em casa agora'}</span></button>}
        <a className="cm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </div>
      <div className="cm-foot">
        <p role="status">{note ?? 'Deixe o alfinete em cima da sua casa. Só a loja e o entregador deste pedido usam o ponto.'}</p>
        <button type="button" onClick={() => void confirm()} disabled={state !== 'ready' || busy !== null} className="sd-gold">{busy === 'saving' ? 'Salvando...' : 'Minha casa é aqui'}</button>
      </div>
    </div>, document.body);
}
