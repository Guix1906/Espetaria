import { Navigation } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { useLivePolling } from '../../lib/useLivePolling';
import '../delivery/sanduba/sanduba.css';
import './courier.css';
import { CourierMap, type CourierInfo } from './CourierMap';
import type { LatLng } from './cityGraph';
import { driverCall, saveDriverName, savedDriverName, usePositionSender, type DriverDelivery } from './courierApi';
import { distanceText } from './courierMotion';

type Gps = 'off' | 'waiting' | 'on' | 'denied' | 'failed';

/** Tela acesa enquanto entrega: com ela apagada, o celular para de informar a posição. */
function useAwake(active: boolean) {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    if (!active) return;
    let lock: { release: () => Promise<void> } | null = null, alive = true;
    const ask = async () => {
      if (document.visibilityState !== 'visible') return;
      try { lock = await (navigator as unknown as { wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen'); if (!alive) void lock.release(); else setAwake(true); }
      catch { if (alive) setAwake(false); }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => { alive = false; document.removeEventListener('visibilitychange', ask); void lock?.release().catch(() => undefined); };
  }, [active]);
  return awake;
}

/** Página do motoboy (#/entregador/<chave>): escolhe a entrega, toca em "Ir agora" e o cliente passa a ver a moto. */
export function DriverPage({ token }: { token: string }) {
  const [name, setName] = useState(savedDriverName);
  const [list, setList] = useState<DriverDelivery[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [gps, setGps] = useState<Gps>('off');
  const [position, setPosition] = useState<LatLng | null>(null);
  const [info, setInfo] = useState<CourierInfo | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const nameRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data, error, offline: down } = await driverCall('driver_deliveries', token);
    setOffline(down);
    if (!error) { setList(data as DriverDelivery[]); setProblem(null); } else if (!down) { setList(null); setProblem(error); }
  }, [token]);
  useEffect(() => { document.title = `Entregas | ${BRAND.name}`; void load(); }, [load]);
  useLivePolling(load, 10_000, !problem);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  const going = useMemo(() => list?.find((d) => d.state === 'GOING' && d.status === 'OUT_FOR_DELIVERY') ?? null, [list]);
  const waiting = list?.filter((d) => d.id !== going?.id && d.state !== 'DONE') ?? [];
  const { push, sentAt } = usePositionSender(token, !!going, () => void load());
  const awake = useAwake(!!going);

  // Lê o GPS só durante uma entrega
  const goingId = going?.id;
  useEffect(() => {
    if (!goingId) { setGps('off'); setPosition(null); setInfo(null); return; }
    if (!('geolocation' in navigator)) { setGps('failed'); return; }
    setGps('waiting');
    const id = navigator.geolocation.watchPosition((p) => { push(p); setPosition({ lat: p.coords.latitude, lng: p.coords.longitude }); setGps('on'); }, (e) => setGps((g) => (e.code === 1 ? 'denied' : g === 'on' ? g : 'failed')), { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [goingId, push]);

  const act = async (id: string, fn: 'driver_start' | 'driver_finish') => {
    if (fn === 'driver_start' && name.trim().length < 2) { setProblem('Escreva o seu nome antes de sair.'); nameRef.current?.focus(); return; }
    setBusy(id); setProblem(null);
    if (fn === 'driver_start') saveDriverName(name.trim());
    const { error } = await driverCall(fn, token, { p_order_id: id, ...(fn === 'driver_start' ? { p_name: name.trim() } : {}) });
    await load();
    setBusy(null);
    if (error) setProblem(error);
  };

  const stale = sentAt > 0 && now - sentAt > 20000;
  const status = gps === 'denied' ? 'Localização bloqueada' : gps === 'failed' ? 'Sem GPS agora' : offline || stale ? 'Sem internet' : sentAt ? 'O cliente está te vendo' : 'Procurando o GPS...';
  const dest = going?.dest_lat != null && going.dest_lng != null ? { lat: going.dest_lat, lng: going.dest_lng } : null;
  const left = info?.remaining != null ? distanceText(info.remaining) : null;
  const address = (d: DriverDelivery) => <><b>{d.street}, {d.number}</b><span>{d.neighborhood}{d.complement && `, ${d.complement}`}</span>{d.reference && <span>Referência: {d.reference}</span>}{d.notes && <span className="cm-note">Recado: {d.notes}</span>}</>;

  return (
    <div className="menu-dark sdel cm-driver">
      {going ? (
        <>
          {!mapFailed && (
            <div className="cm-stage">
              {position ? <CourierMap follow position={position} home={dest} streetHint={going.street} onInfo={setInfo} onFail={() => setMapFailed(true)} /> : <p className="cm-wait" role="status">{gps === 'denied' ? 'Libere a localização para aparecer no mapa.' : 'Procurando o GPS...'}</p>}
              <div className="cm-top"><span className={`cm-live ${gps !== 'on' || offline || stale ? 'is-off' : ''}`} role="status"><i aria-hidden="true" />{status}</span></div>
            </div>
          )}
          <div className="cm-foot">
            <div className="cm-address"><span className="cm-tag">Pedido {going.order_number}, {going.customer}{left && ` · ${info!.approximate ? 'cerca de ' : ''}${left.value} ${left.unit}`}</span>{address(going)}</div>
            {gps === 'denied' && <p className="sd-err" role="alert">Abra os ajustes do navegador, permita a localização para este site e recarregue a página.</p>}
            {!awake && gps !== 'denied' && <p className="cm-hint">Não deixe a tela apagar: com ela apagada o cliente para de ver a moto.</p>}
            {problem && <p className="sd-err" role="alert">{problem}</p>}
            <button type="button" disabled={busy !== null} onClick={() => void act(going.id, 'driver_finish')} className="sd-gold mt-3">{busy === going.id ? 'Salvando...' : 'Entreguei'}</button>
          </div>
        </>
      ) : (
        <div className="cm-start">
          <img src={BRAND.logo} alt={BRAND.name} width={88} height={88} />
          <h1>Entregas</h1>
          {list && <div className="sd-f"><label htmlFor="cm-name">Seu nome</label><input id="cm-name" ref={nameRef} value={name} maxLength={40} autoComplete="given-name" onChange={(e) => setName(e.target.value)} placeholder="O cliente vê este nome" /></div>}
          {problem && <p className="sd-err" role="alert">{problem}</p>}
          {offline && <p className="sd-err" role="status">Sem internet. Tentando de novo...</p>}
          {!list && !problem && !offline && <p role="status">Carregando...</p>}
          {list && !waiting.length && <p className="cm-empty">Nenhuma entrega pronta agora. Quando a loja liberar uma, ela aparece aqui sozinha.</p>}
        </div>
      )}
      {waiting.length > 0 && (
        <section className="cm-list" aria-label="Entregas para fazer">
          <h2>{going ? 'Depois desta' : 'Para entregar'}</h2>
          <ul>
            {waiting.map((d) => (
              <li key={d.id}>
                <div className="cm-address"><span className="cm-tag">Pedido {d.order_number}, {d.customer}</span>{address(d)}{d.other_driver && <span className="cm-note">{d.other_driver} está levando.</span>}</div>
                {!going && <button type="button" disabled={busy !== null} onClick={() => void act(d.id, 'driver_start')} className="sd-gold"><Navigation className="sd-ic" aria-hidden="true" />{busy === d.id ? 'Abrindo...' : 'Ir agora'}</button>}
              </li>
            ))}
          </ul>
          {!going && <p className="cm-hint">Ao tocar em "Ir agora", o celular pede a sua localização. Só o cliente desta entrega vê, e para quando você tocar em "Entreguei". Deixe a tela acesa no caminho.</p>}
        </section>
      )}
    </div>
  );
}
