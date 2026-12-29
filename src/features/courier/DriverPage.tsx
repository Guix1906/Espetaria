import { Map as MapIcon, Navigation } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { useLivePolling } from '../../lib/useLivePolling';
import '../delivery/sanduba/sanduba.css';
import './courier.css';
import { CourierMap, type CourierInfo } from './CourierMap';
import type { LatLng } from './cityGraph';
import { loadCity } from './cityMap';
import { SHOP, toLatLng, toPoint, type CityGraph, type Point } from './cityGraph';
import { testRide, tripOrder } from './courierTrip';
import { driverCall, saveDriverName, savedDriverName, usePositionSender, type DriverDelivery } from './courierApi';
import { saveDriverKey } from './courierInstall';
import { distanceText } from './courierMotion';
import { InstallHint } from './InstallHint';
import { directionsUrl } from './place';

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

/**
 * Página do motoboy (#/entregador/<chave>): UM toque por saída (pedido do dono, 27/12). Os prontos já vêm marcados;
 * depois de "Sair" o banco troca de entrega sozinho (supabase/pontox/026_saida_do_motoboy.sql) e "Entreguei" fica de reserva.
 */
export function DriverPage({ token, test = false }: { token: string; /** Teste sem sair do lugar: a moto anda sozinha da loja até a casa, pelas ruas. */ test?: boolean }) {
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
    if (!token) { setProblem('Leia de novo o QR Code da loja (Delivery, Link do motoboy) para abrir as suas entregas.'); return; }
    const { data, error, offline: down } = await driverCall('driver_deliveries', token);
    setOffline(down);
    if (!error) { setList(data as DriverDelivery[]); setProblem(null); if (!test) saveDriverKey(token); } else if (!down) { setList(null); setProblem(error); }
  }, [token, test]);
  useEffect(() => { document.title = `Entregas | ${BRAND.name}`; void load(); }, [load]);
  useLivePolling(load, test ? 3_000 : 10_000, !problem);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  const going = useMemo(() => list?.find((d) => d.state === 'GOING' && d.status === 'OUT_FOR_DELIVERY') ?? null, [list]);
  // Ruas da cidade, para pôr a casa mais perto primeiro; sem elas, vai na ordem do pedido
  const [graph, setGraph] = useState<CityGraph | null>(null);
  useEffect(() => { let alive = true; void loadCity().then((c) => { if (alive) setGraph(c.graph); }).catch(() => undefined); return () => { alive = false; }; }, []);
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const picked = (d: DriverDelivery) => changed[d.id] ?? d.pick;
  const queue = (list ?? []).filter((d) => d.mine && d.state === 'WAITING' && d.status === 'OUT_FOR_DELIVERY').sort((a, b) => a.seq - b.seq);
  const free = (list ?? []).filter((d) => d.id !== going?.id && d.state === 'NONE' || (!going && d.mine && d.state === 'WAITING'));
  const visited = (list ?? []).filter((d) => d.mine && d.state === 'DONE');
  const ordered = tripOrder(free, (d) => (d.dest_lat != null && d.dest_lng != null ? toPoint({ lat: d.dest_lat, lng: d.dest_lng }) : graph?.street(d.street) ?? null));
  const taking = ordered.filter((d) => picked(d) && !d.other_driver);
  const { push, sentAt } = usePositionSender(token, !!going, () => void load());
  const awake = useAwake(!!going);

  // Lê o GPS só durante uma entrega
  const goingId = going?.id;
  // Trocou de entrega sozinho: um toque de vibração avisa sem precisar olhar
  const lastGoing = useRef<string | undefined>(undefined);
  useEffect(() => { if (goingId && lastGoing.current && lastGoing.current !== goingId) navigator.vibrate?.(250); lastGoing.current = goingId; }, [goingId]);
  const testAt = useRef<Point>(toPoint(SHOP));
  useEffect(() => {
    if (!test || !goingId || !going) return;
    const house = going.dest_lat != null && going.dest_lng != null ? toPoint({ lat: going.dest_lat, lng: going.dest_lng }) : graph?.street(going.street) ?? null;
    const ride = graph && house ? testRide(graph, testAt.current, house, toPoint(SHOP)) : null;
    if (!ride) { setGps(graph ? 'failed' : 'waiting'); return; }
    const since = Date.now();
    const tick = () => {
      testAt.current = ride((Date.now() - since) / 1000);
      const at = toLatLng(testAt.current);
      push({ coords: { latitude: at.lat, longitude: at.lng, heading: null } } as unknown as GeolocationPosition);
      setPosition(at); setGps('on');
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [test, goingId, going?.dest_lat, going?.dest_lng, graph, push]);
  useEffect(() => {
    if (!goingId) { setGps('off'); setPosition(null); setInfo(null); return; }
    if (test) return;
    if (!('geolocation' in navigator)) { setGps('failed'); return; }
    setGps('waiting');
    const id = navigator.geolocation.watchPosition((p) => { push(p); setPosition({ lat: p.coords.latitude, lng: p.coords.longitude }); setGps('on'); }, (e) => setGps((g) => (e.code === 1 ? 'denied' : g === 'on' ? g : 'failed')), { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [test, goingId, push]);

  const leave = async (ids: string[], key: string) => {
    if (name.trim().length < 2) { setProblem('Escreva o seu nome antes de sair.'); nameRef.current?.focus(); return; }
    setBusy(key); setProblem(null);
    saveDriverName(name.trim());
    const { error } = await driverCall('driver_start_trip', token, { p_order_ids: ids, p_name: name.trim() });
    await load();
    setBusy(null);
    if (error) setProblem(error); else { setChanged({}); window.scrollTo(0, 0); }
  };
  // Teste: mandou para entrega no painel, a moto sai sozinha. Só com UMA entrega na lista, para nunca pegar pedido de cliente de verdade.
  const alone = test && list?.length === 1 ? list[0]! : null;
  const autoId = alone && alone.status === 'OUT_FOR_DELIVERY' && alone.state === 'NONE' && !alone.other_driver ? alone.id : null;
  const autoDone = useRef('');
  useEffect(() => {
    if (!autoId || autoDone.current === autoId) return;
    autoDone.current = autoId;
    void driverCall('driver_start_trip', token, { p_order_ids: [autoId], p_name: name.trim().length > 1 ? name.trim() : 'Teste' }).then(({ error }) => { if (error) { autoDone.current = ''; setProblem(error); } void load(); });
  }, [autoId, token, name, load]);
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
  const status = test && gps === 'failed' ? 'Marque a casa no mapa' : gps === 'denied' ? 'Localização bloqueada' : gps === 'failed' ? 'Sem GPS agora' : offline || stale ? 'Sem internet' : sentAt ? 'O cliente está te vendo' : 'Procurando o GPS...';
  const dest = going?.dest_lat != null && going.dest_lng != null ? { lat: going.dest_lat, lng: going.dest_lng } : null;
  const left = info?.remaining != null ? distanceText(info.remaining) : null;
  const address = (d: DriverDelivery) => <><b>{d.street}, {d.number}</b><span>{d.neighborhood}{d.complement && `, ${d.complement}`}</span>{d.reference && <span>Referência: {d.reference}</span>}{d.notes && <span className="cm-note">Recado: {d.notes}</span>}</>;

  return (
    <div className="menu-dark sdel cm-driver">
      {test && <p className="cm-test" role="status">{going ? 'Modo de teste: a moto anda sozinha, sem usar o seu GPS.' : 'Modo de teste: deixe esta página aberta e mande o pedido para entrega no painel. A moto sai sozinha.'}</p>}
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
            <a href={directionsUrl({ dest, street: going.street, number: going.number, neighborhood: going.neighborhood })} target="_blank" rel="noreferrer" className="sd-ghost mt-3"><MapIcon className="sd-ic mr-2" aria-hidden="true" />Abrir no Google Maps</a>
            <button type="button" disabled={busy !== null} onClick={() => void act(going.id, 'driver_finish')} className="sd-gold mt-3">{busy === going.id ? 'Salvando...' : 'Entreguei'}</button>
            {gps === 'denied' && <p className="sd-err" role="alert">Abra os ajustes do navegador, permita a localização para este site e recarregue a página.</p>}
            {!awake && gps !== 'denied' && <p className="cm-hint">Não deixe a tela apagar: com ela apagada o cliente para de ver a moto.</p>}
            {problem && <p className="sd-err" role="alert">{problem}</p>}
            <p className="cm-hint">{dest ? 'Ao sair da porta, a próxima entrega entra sozinha. Só toque em "Entreguei" se ela não trocar.' : 'O cliente não marcou a casa no mapa. Pare na porta e toque em "Entreguei" quando terminar: na próxima vez a casa já aparece marcada.'} Com o Google Maps aberto, o cliente para de ver a moto até você voltar para esta tela.</p>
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
          {list && !free.length && <p className="cm-empty">Nenhuma entrega pronta agora. Quando a loja liberar uma, ela aparece aqui sozinha.</p>}
          {list && !test && <InstallHint />}
        </div>
      )}
      {!going && ordered.length > 0 && (
        <section className="cm-list" aria-label="Entregas para levar">
          <h2>O que você vai levar?</h2>
          <ul>
            {ordered.map((d) => (
              <li key={d.id} className={d.other_driver ? 'is-taken' : undefined}>
                <label className="cm-pick">
                  <input type="checkbox" checked={picked(d) && !d.other_driver} disabled={!!d.other_driver || busy !== null} onChange={(e) => setChanged((c) => ({ ...c, [d.id]: e.target.checked }))} />
                  <span className="cm-address"><span className="cm-tag">Pedido {d.order_number}, {d.customer}</span>{address(d)}{d.other_driver && <span className="cm-note">{d.other_driver} está levando.</span>}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="cm-go">
            <button type="button" disabled={busy !== null || !taking.length} onClick={() => void leave(taking.map((d) => d.id), 'sair')} className="sd-gold"><Navigation className="sd-ic" aria-hidden="true" />{busy === 'sair' ? 'Saindo...' : !taking.length ? 'Marque o que vai levar' : taking.length === 1 ? 'Sair com 1 entrega' : `Sair com ${taking.length} entregas`}</button>
          </div>
          <p className="cm-hint">{test ? 'A moto sai da loja e vai até a casa sozinha.' : 'O celular vai pedir a sua localização.'} Cada cliente só vê a moto na vez dele. Deixe esta tela aberta e acesa no caminho.</p>
        </section>
      )}
      {going && queue.length > 0 && (
        <section className="cm-list" aria-label="Próximas entregas">
          <h2>Depois desta</h2>
          <ul>
            {queue.map((d) => (
              <li key={d.id}>
                <div className="cm-address"><span className="cm-tag">Pedido {d.order_number}, {d.customer}</span>{address(d)}</div>
                <button type="button" disabled={busy !== null} onClick={() => void act(d.id, 'driver_start')} className="sd-ghost mt-3">{busy === d.id ? 'Trocando...' : 'Ir para esta agora'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {going && ordered.some((d) => !d.other_driver) && (
        <section className="cm-list" aria-label="Outras entregas na loja">
          <h2>Prontas na loja</h2>
          <ul>
            {ordered.filter((d) => !d.other_driver).map((d) => (
              <li key={d.id}>
                <div className="cm-address"><span className="cm-tag">Pedido {d.order_number}, {d.customer}</span>{address(d)}</div>
                <button type="button" disabled={busy !== null} onClick={() => void leave([d.id], d.id)} className="sd-ghost mt-3">{busy === d.id ? 'Juntando...' : 'Levar também'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {visited.length > 0 && (
        <section className="cm-list" aria-label="Entregas já visitadas">
          <h2>Já visitadas</h2>
          <ul>
            {visited.map((d) => (
              <li key={d.id}>
                <div className="cm-address"><span className="cm-tag">Pedido {d.order_number}, {d.customer}</span>{address(d)}</div>
                <button type="button" disabled={busy !== null} onClick={() => void act(d.id, 'driver_start')} className="sd-ghost mt-3">{busy === d.id ? 'Voltando...' : 'Ainda não entreguei'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
