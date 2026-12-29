import { LocateFixed, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createCityMap, type CityMapKit } from './cityMap';
import { SHOP, toLatLng, type LatLng } from './cityGraph';
import { gpsVerdict } from './place';

/** Cliente marca a casa: o mapa anda por baixo do alfinete, que fica parado no meio. */
export function HousePicker({ initial, street, onClose, onConfirm, onSkip }: {
  initial: LatLng | null; street: string; onClose: () => void;
  /** Devolve a mensagem de erro, ou nada quando deu certo. */
  onConfirm: (home: LatLng) => void | Promise<string | null | void>;
  /** Pergunta "É aqui a entrega?" ao enviar o pedido: busca a localização sozinha e deixa enviar sem marcar. */
  onSkip?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const kit = useRef<CityMapKit | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [busy, setBusy] = useState<'locating' | 'saving' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const close = useRef(onClose); close.current = onClose;
  const touched = useRef(false);

  useEffect(() => {
    let alive = true;
    void createCityMap(box.current!, initial ?? SHOP, initial ? 17.3 : 14.6).then((made) => {
      if (!alive) { made.map.remove(); return; }
      kit.current = made;
      const middle = initial ? null : made.graph.street(street);
      if (middle) { const c = toLatLng(middle); made.map.jumpTo({ center: [c.lng, c.lat], zoom: 16.6 }); }
      made.map.on('dragstart', () => { touched.current = true; });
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

  const locate = (auto = false) => {
    if (!('geolocation' in navigator)) { setNote('Este aparelho não informa a localização. Arraste o mapa até a sua casa.'); return; }
    setBusy('locating'); setNote(null);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setBusy(null);
      // O cliente já está arrastando o mapa: não puxa de volta
      if (!kit.current || (auto && touched.current)) return;
      const here = { lat: coords.latitude, lng: coords.longitude };
      const { use, note: message } = gpsVerdict(here, street, kit.current.graph, coords.accuracy);
      if (use) kit.current.map.easeTo({ center: [here.lng, here.lat], zoom: 17.6, duration: 900 });
      setNote(message);
    }, () => { setBusy(null); setNote('Não deu para usar a sua localização. Arraste o mapa até a sua casa.'); }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
  };
  // Ao enviar o pedido a localização é buscada sozinha; o celular ainda pede a permissão do cliente
  useEffect(() => { if (state === 'ready' && onSkip && !initial) locate(true); }, [state]);
  const confirm = async () => {
    if (!kit.current) return;
    const { lng, lat } = kit.current.map.getCenter();
    setBusy('saving');
    const problem = await onConfirm({ lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6 });
    if (problem) { setBusy(null); setNote(problem); }
  };

  return createPortal(
    <div className="menu-dark sdel cm-picker" role="dialog" aria-modal="true" aria-label={onSkip ? 'É aqui a entrega?' : 'Marcar minha casa no mapa'}>
      <div className="cm-stage">
        <div ref={box} className="cm-map" />
        {state === 'loading' && <p className="cm-wait" role="status">Abrindo o mapa...</p>}
        {state === 'failed' && <p className="cm-wait" role="alert">O mapa não abriu agora. Você pode enviar o pedido sem marcar.</p>}
        {state === 'ready' && <div className={`cm-pin cm-home ${moving ? 'is-up' : ''}`} aria-hidden="true"><div><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3L2.500 11.200h3V20h5v-5.500h3V20h5v-8.800h3z" /></svg></div></div>}
        <div className="cm-top"><button type="button" onClick={onClose} aria-label="Fechar" className="cm-round"><X className="sd-ic" /></button><span className="cm-live">{onSkip ? 'É aqui a entrega?' : 'Arraste até a sua casa'}</span></div>
        {state === 'ready' && <button type="button" onClick={() => locate()} disabled={busy !== null} className="cm-view"><LocateFixed aria-hidden="true" /><span>{busy === 'locating' ? 'Procurando...' : 'Estou em casa agora'}</span></button>}
        <a className="cm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </div>
      <div className="cm-foot">
        <p role="status">{note ?? (busy === 'locating' ? 'Procurando a sua localização...' : 'Deixe o alfinete em cima da sua casa. Só a loja e o entregador usam o ponto.')}</p>
        <button type="button" onClick={() => void confirm()} disabled={state !== 'ready' || busy === 'saving' || (busy === 'locating' && !touched.current)} className="sd-gold">{busy === 'saving' ? 'Salvando...' : onSkip ? 'Sim, é aqui' : 'Minha casa é aqui'}</button>
        {onSkip && <button type="button" onClick={onSkip} disabled={busy === 'saving'} className="sd-ghost mt-3">Enviar sem marcar</button>}
      </div>
    </div>, document.body);
}
