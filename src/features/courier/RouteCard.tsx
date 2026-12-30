import { ArrowUp, CornerUpLeft, CornerUpRight, LocateFixed, MapPin, Undo2 } from 'lucide-react';
import type { CourierInfo } from './CourierMap';

const ICONS = { left: CornerUpLeft, right: CornerUpRight, back: Undo2, ahead: ArrowUp, arrived: MapPin } as const;

/** Aviso grande em cima do mapa do motoboy: a próxima virada, para ler de relance. */
export function RouteCard({ info, live, denied }: { info: CourierInfo | null; /** O GPS já respondeu. */ live: boolean; denied: boolean }) {
  if (!info) return null;
  const guide = info.guide;
  const Icon = denied || !live || !guide ? LocateFixed : ICONS[guide.icon];
  const title = denied ? 'Localização bloqueada' : !guide ? 'Rua fora do mapa' : live ? guide.title : 'Rota pronta';
  const detail = denied ? 'Libere para a rota acompanhar você' : !guide ? 'Toque em Caminho para ir pelo Google Maps' : live ? guide.detail : 'Procurando o GPS para acompanhar você';
  return <div className="cm-turn" role="status"><Icon aria-hidden="true" /><div><b>{title}</b><span>{detail}</span></div></div>;
}
