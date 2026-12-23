import { BRAND } from '../../lib/brand';
import { Beer, Flame, UtensilsCrossed } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SectionTabs } from '../../components/ui/SectionTabs';
import { isPendingProduction } from '../../lib/productionStatus';
import { useAuthStore } from '../../stores/useAuthStore';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useTableStore } from '../../stores/useTableStore';
import { GrillKDSView } from './GrillKDSView';
import { KitchenKDSView } from './KitchenKDSView';

/** Cozinha e bar trabalham pelo cupom impresso na espetaria; no Sanduba do Del, Cozinha e Bar têm fila na tela. */
export type KDSSubSector = 'grill' | 'kitchen' | 'bar';

export function KDSModule() {
  const isSanduba = BRAND.id === 'pontox';
  const { currentProfile } = useAuthStore();
  const { orderItems } = useTableStore();
  const deliveryOrders = useDeliveryStore((s) => s.deliveryOrders);
  // Delivery/retirada também contam
  const grillCount = orderItems.filter((i) => (isSanduba ? (i.sector === 'KITCHEN' || i.sector === 'GRILL') : true) && isPendingProduction(i)).length + deliveryOrders
    .filter((o) => o.status === 'PREPARING' || o.status === 'CONFIRMED')
    .reduce((sum, o) => sum + o.items.filter((i) => (isSanduba ? (i.sector === 'KITCHEN' || i.sector === 'GRILL') : i.sector === 'GRILL')).length, 0);
  const barCount = orderItems.filter((i) => i.sector === 'BAR' && isPendingProduction(i)).length + deliveryOrders
    .filter((o) => o.status === 'PREPARING' || o.status === 'CONFIRMED')
    .reduce((sum, o) => sum + o.items.filter((i) => i.sector === 'BAR').length, 0);

  const [activeSector, setActiveSectorState] = useState<KDSSubSector>(() => {
    try {
      const saved = localStorage.getItem('ponto_active_kds_sector') as KDSSubSector;
      if (isSanduba) {
        if (saved === 'kitchen' || saved === 'bar') return saved;
        return currentProfile.role === 'BAR' ? 'bar' : 'kitchen';
      }
      if (saved === 'grill' || saved === 'kitchen') return saved;
    } catch {}
    if (isSanduba) return currentProfile.role === 'BAR' ? 'bar' : 'kitchen';
    return currentProfile.role === 'COZINHA' ? 'kitchen' : 'grill';
  });

  const setActiveSector = (sector: KDSSubSector) => {
    setActiveSectorState(sector);
    try {
      localStorage.setItem('ponto_active_kds_sector', sector);
    } catch {}
  };

  useEffect(() => {
    if (isSanduba) {
      if (currentProfile.role === 'BAR') setActiveSector('bar');
      else if (currentProfile.role === 'COZINHA' || currentProfile.role === 'CHURRASQUEIRA') setActiveSector('kitchen');
      else if (activeSector === 'grill') setActiveSector('kitchen');
      return;
    }
    if (currentProfile.role === 'COZINHA') setActiveSector('kitchen');
    else if (currentProfile.role === 'CHURRASQUEIRA') setActiveSector('grill');
  }, [currentProfile.role, isSanduba]);

  return (
    <div className="min-w-0">
      <div className="bg-surface px-4 pt-2 sm:px-6 xl:px-8">
        <div className="mx-auto max-w-[1536px]">
          <SectionTabs
            label="Setor de produção"
            value={activeSector}
            onChange={setActiveSector}
            items={isSanduba ? [
              { id: 'kitchen', label: 'Cozinha', icon: UtensilsCrossed, count: grillCount },
              { id: 'bar', label: 'Bar', icon: Beer, count: barCount },
            ] : [
              { id: 'grill', label: 'Churrasqueira', icon: Flame, count: grillCount },
              { id: 'kitchen', label: 'Cozinha e cubas', icon: UtensilsCrossed },
            ]}
          />
        </div>
      </div>
      {isSanduba
        ? <GrillKDSView sectorFilter={activeSector === 'bar' ? 'BAR' : 'KITCHEN'} />
        : activeSector === 'grill' ? <GrillKDSView /> : <KitchenKDSView />}
    </div>
  );
}
