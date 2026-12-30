import { useEffect, useRef, useState } from 'react';
import type { GeoJSONSource, Map as CityMap, Marker } from 'maplibre-gl';
import { BRAND } from '../../lib/brand';
import { createCityMap } from './cityMap';
import { SHOP, toLatLng, toPoint, type LatLng, type Point } from './cityGraph';
import { CourierMotion } from './courierMotion';
import { guideFor, type Guide } from './routeGuide';

export interface CourierInfo { /** Metros pelas ruas; null = sem casa para medir. */ remaining: number | null; /** Casa não marcada: medido até o meio da rua. */ approximate: boolean; street: string; /** Próxima virada (só na tela do motoboy). */ guide: Guide | null }
type View = 'auto' | 'near' | 'free';

interface Props {
  /** null = o motoboy ainda não ligou a posição: aparece o caminho da loja até a casa (ver atShop). */
  position: LatLng | null;
  /** Quando a posição foi medida (ms): separa leitura nova de repetida. */
  seenAt?: number;
  home: LatLng | null;
  /** Rua do pedido, para uma distância aproximada quando a casa não foi marcada. */
  streetHint?: string;
  onInfo: (info: CourierInfo) => void;
  onFail?: () => void;
  /** Tela do motoboy: avisa a próxima virada e a moto anda colada no GPS. Abre na rota inteira, como o mapa do cliente. */
  follow?: boolean;
  /** Sem posição ainda, mas acabou de sair: a moto fica parada na loja, no lugar da logo (pedido do dono, 27/12). */
  atShop?: boolean;
}

const HOUSE = '<div><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3L2.500 11.200h3V20h5v-5.500h3V20h5v-8.800h3z"/></svg></div>';
const element = (className: string, html = '') => { const el = document.createElement('div'); el.className = className; el.innerHTML = html; return el; };
const turn = (a: number, b: number) => ((b - a + 540) % 360) - 180;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Mapa com a moto andando de verdade: desliza entre uma leitura do GPS e outra e enquadra sozinho a moto e a casa. */
export function CourierMap({ position, seenAt, home, streetHint, onInfo, onFail, follow = false, atShop = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>('auto');
  const [ready, setReady] = useState(false);
  const waiting = !position;
  const live = useRef({ view, onInfo, onFail, approximate: false, jump: true, waiting, atShop, touching: false });
  live.current.waiting = waiting; live.current.atShop = atShop;
  live.current.view = view; live.current.onInfo = onInfo; live.current.onFail = onFail;
  const motion = useRef<CourierMotion | null>(null);
  const places = useRef<{ map: CityMap; home: Marker; halo: Marker; street: (name: string) => Point | null } | null>(null);

  useEffect(() => {
    let alive = true, frame = 0, dispose = () => {};
    void createCityMap(box.current!).then(({ map, graph, M }) => {
      if (!alive) { map.remove(); return; }
      const ride = new CourierMotion(graph, follow ? 2 : undefined);
      motion.current = ride;
      const marker = (el: HTMLElement, anchor: 'center' | 'bottom', offset: [number, number] = [0, 0]) => new M.Marker({ element: el, anchor, offset, subpixelPositioning: true }).setLngLat([SHOP.lng, SHOP.lat]);
      const shop = marker(element('cm-shop', `<img alt="${BRAND.name}" src="${BRAND.logo}">`), 'center');
      places.current = { map, halo: marker(element('cm-halo'), 'center'), home: marker(element('cm-home', HOUSE), 'bottom', [0, -9]), street: (name) => graph.street(name) };
      const bikeEl = element('cm-moto'), bike = marker(bikeEl, 'center', [0, -11]);
      for (const event of ['dragstart', 'zoomstart'] as const) map.on(event, (e) => { if ((e as { originalEvent?: Event }).originalEvent) { live.current.view = 'free'; setView('free'); } });
      // O enquadramento automático roda a cada quadro e cancelava o dedo do cliente: enquanto ele toca, o mapa não se mexe sozinho
      const canvas = map.getCanvasContainer(), hold = () => { live.current.touching = true; }, release = (e: PointerEvent | TouchEvent) => { if (!('touches' in e) || e.touches.length === 0) live.current.touching = false; };
      const free = () => { live.current.view = 'free'; setView('free'); };
      canvas.addEventListener('pointerdown', hold, true); canvas.addEventListener('touchstart', hold, { capture: true, passive: true }); canvas.addEventListener('wheel', free, { capture: true, passive: true }); canvas.addEventListener('dblclick', free, true);
      window.addEventListener('pointerup', release); window.addEventListener('touchend', release); window.addEventListener('touchcancel', release);
      dispose = () => { window.removeEventListener('pointerup', release); window.removeEventListener('touchend', release); window.removeEventListener('touchcancel', release); map.remove(); };

      // Enquadramento "ver o caminho": o mapa fica parado e só a moto anda (leve); ele se ajeita quando o trecho muda bastante
      let kept: { lng: number; lat: number; zoom: number } | null = null;
      let before = performance.now(), drawn = 0, told = 0, shown: boolean | null = null, spriteAt = -1, routeNames = '', lineKey = '';
      // A virada só é recalculada quando a rota muda (leitura nova do GPS), não a cada quadro
      let guideKey: unknown[] = [], guide: Guide | null = null;
      const guideOf = (route: CourierMotion['route'], approximate: boolean) => { if (guideKey[0] !== route || guideKey[1] !== approximate) { guideKey = [route, approximate]; guide = guideFor(route, approximate); } return guide; };
      const loop = (now: number) => {
        frame = requestAnimationFrame(loop);
        // Tela de 90 ou 120 Hz: 60 quadros por segundo bastam
        if (now - before < 14) return;
        const dt = Math.min(0.1, (now - before) / 1000); before = now;
        ride.step(dt);
        const at = ride.position;
        if (!at) return;
        if (ride.jumped) { ride.jumped = false; live.current.jump = true; }
        const { jump, waiting: parked } = live.current, mode = parked && live.current.view === 'near' ? 'auto' : live.current.view, here = toLatLng(at), ahead = ride.ahead;
        const moto = !parked || live.current.atShop;
        // A moto toma o lugar da logo da loja; a logo só volta quando não há moto para mostrar (ou na tela do motoboy)
        if (shown !== moto) { shown = moto; if (moto) bike.addTo(map); else bike.remove(); if (moto && !follow) shop.remove(); else shop.addTo(map); }
        bike.setLngLat([here.lng, here.lat]);
        const lineAt = `${at[0].toFixed(0)},${at[1].toFixed(0)},${ahead.length},${ride.remaining === null}`;
        if (jump || (now - drawn > 350 && lineAt !== lineKey)) {
          drawn = now; lineKey = lineAt;
          const coordinates = ride.remaining === null ? [] : ahead.map((p) => { const g = toLatLng(p); return [g.lng, g.lat]; });
          (map.getSource('ahead') as GeoJSONSource).setData({ type: 'FeatureCollection', features: coordinates.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } }] : [] });
        }
        if (mode === 'free') kept = null;
        if (mode !== 'free' && !live.current.touching) {
          const size = map.getContainer(), H = size.clientHeight, W = size.clientWidth;
          let want = { lng: here.lng, lat: here.lat, zoom: 16.4, pitch: 0, bearing: 0 };
          if (mode === 'near') want = { ...want, zoom: 17.1, pitch: 45, bearing: ride.heading };
          else if (ride.remaining !== null) {
            let w = 180, s = 90, e = -180, n = -90;
            for (const p of ahead) { const g = toLatLng(p); w = Math.min(w, g.lng); e = Math.max(e, g.lng); s = Math.min(s, g.lat); n = Math.max(n, g.lat); }
            const fit = map.cameraForBounds([[w, s], [e, n]], { bearing: 0, maxZoom: 17, padding: { top: Math.min(118, H * 0.34), bottom: Math.min(follow ? 80 : 108, H * 0.3), left: Math.min(62, W * 0.17), right: Math.min(62, W * 0.17) } });
            const c = fit?.center as { lng: number; lat: number } | undefined;
            if (fit && c) want = { lng: c.lng, lat: c.lat, zoom: fit.zoom ?? 15, pitch: 0, bearing: 0 };
          }
          if (mode === 'auto') {
            const at2 = map.project([here.lng, here.lat]), edge = at2.x < W * 0.1 || at2.x > W * 0.9 || at2.y < 70 || at2.y > H - (follow ? 60 : 86);
            if (jump || !kept || edge || want.zoom - kept.zoom > 0.45 || kept.zoom - want.zoom > 0.15) kept = { lng: want.lng, lat: want.lat, zoom: want.zoom };
            want = { ...want, ...kept };
          } else kept = null;
          const k = jump ? 1 : 1 - Math.exp(-dt * (mode === 'near' ? 3.2 : 2)), slow = jump ? 1 : 1 - Math.exp(-dt * 1.8), c = map.getCenter();
          // Parado no lugar certo: não redesenha o mapa inteiro à toa
          const px = 512 * 2 ** map.getZoom() / 360, settled = !jump && Math.hypot(want.lng - c.lng, want.lat - c.lat) * px < 0.6
            && Math.abs(want.zoom - map.getZoom()) < 0.004 && Math.abs(want.pitch - map.getPitch()) < 0.2 && Math.abs(turn(map.getBearing(), want.bearing)) < 0.3;
          if (!settled) map.jumpTo({ center: [mix(c.lng, want.lng, k), mix(c.lat, want.lat, k)], zoom: mix(map.getZoom(), want.zoom, slow), pitch: mix(map.getPitch(), want.pitch, slow), bearing: map.getBearing() + turn(map.getBearing(), want.bearing) * slow });
        }
        // 72 fotos da moto, uma a cada 5 graus (public/mapa/moto-2.webp, 9 colunas por 8 linhas)
        const out = parked ? ahead.find((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) > 12) : undefined;
        const heading = out ? Math.atan2(out[0] - at[0], -(out[1] - at[1])) * 180 / Math.PI : ride.heading;
        const sprite = Math.round((((heading - map.getBearing()) % 360) + 360) % 360 / 5) % 72;
        if (sprite !== spriteAt) { spriteAt = sprite; bikeEl.style.backgroundPosition = `${(sprite % 9) / 8 * 100}% ${Math.floor(sprite / 9) / 7 * 100}%`; }
        live.current.jump = false;
        if (now - told > 300) {
          told = now;
          // Motoboy: o que falta conta da leitura de agora, igual à virada; cliente: conta de onde a moto aparece
          live.current.onInfo({ remaining: follow ? ride.route?.length ?? null : ride.remaining, approximate: live.current.approximate, street: ride.street, guide: follow ? guideOf(ride.route, live.current.approximate) : null });
          // Nome das ruas do caminho fica ao lado da linha vermelha, não em cima dela
          const list = ride.streets, key = list.join('|');
          if (key !== routeNames) { routeNames = key; const on = ['in', ['get', 'n'], ['literal', list]]; map.setFilter('nomes', ['all', ['has', 'n'], ['!', on]] as never); map.setFilter('nomesRota', ['all', ['has', 'n'], on] as never); }
        }
      };
      frame = requestAnimationFrame(loop);
      setReady(true);
    }).catch(() => { if (alive) live.current.onFail?.(); });
    return () => { alive = false; cancelAnimationFrame(frame); dispose(); motion.current = null; places.current = null; };
  }, []);

  useEffect(() => {
    if (!ready || !motion.current || !places.current) return;
    const exact = home ? toPoint(home) : null, spot = exact ?? (streetHint ? places.current.street(streetHint) : null);
    live.current.approximate = !exact && !!spot;
    live.current.jump = true;
    motion.current.setHome(spot);
    const { map, home: pin, halo } = places.current;
    if (!spot) { pin.remove(); halo.remove(); return; }
    const at = toLatLng(spot);
    for (const m of [halo, pin]) { m.setLngLat([at.lng, at.lat]); m.addTo(map); }
    pin.getElement().classList.toggle('is-approx', !exact);
    // Nome do ponto: o cliente se localiza sem adivinhar o que é o alfinete
    pin.getElement().dataset.label = follow ? 'Entrega' : exact ? 'Sua casa' : 'Sua rua';
  }, [ready, home?.lat, home?.lng, streetHint]);

  // Sem posição, o caminho é medido a partir da loja; a primeira leitura de verdade põe a moto no lugar certo
  useEffect(() => { if (ready) { motion.current?.restart(); if (waiting) motion.current?.update(SHOP, Date.now()); } }, [ready, waiting]);
  useEffect(() => { if (ready && position) motion.current?.update(position, seenAt ?? Date.now()); }, [ready, position]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div ref={box} className="cm-map" />
      {!ready && <p className="cm-wait" role="status">Abrindo o mapa...</p>}
      {ready && (
        <div className="cm-zoom">
          <button type="button" aria-label="Aproximar o mapa" onClick={() => { setView('free'); live.current.view = 'free'; places.current?.map.zoomIn({ duration: 250 }); }}>+</button>
          <button type="button" aria-label="Afastar o mapa" onClick={() => { setView('free'); live.current.view = 'free'; places.current?.map.zoomOut({ duration: 250 }); }}>−</button>
        </div>
      )}
      {ready && (!waiting || view === 'free') && (
        <button type="button" className="cm-view" onClick={() => setView((v) => (v === 'auto' ? 'near' : 'auto'))}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="6" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></svg>
          <span>{view === 'auto' ? 'Seguir a moto' : view === 'near' ? 'Ver o caminho' : 'Centralizar'}</span>
        </button>
      )}
      <a className="cm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
    </>
  );
}
