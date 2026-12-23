import { useEffect, useState } from 'react';
import { BRAND } from '../../lib/brand';
import { isSupabaseConfigured } from '../../lib/supabase';
import { useLivePolling } from '../../lib/useLivePolling';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useStockStore } from '../../stores/useStockStore';
import { MenuSplash } from './MenuSplash';
import { PublicMenuApp } from './PublicMenuApp';

/**
 * Cardápio digital público (link enviado pelo WhatsApp).
 * Não exige login: lê o cardápio e envia pedidos por funções públicas do banco,
 * que validam preço, bairro e estoque no servidor.
 */
export function PublicMenuPage() {
  const { loadPublicMenu, refreshTrackingStatus } = useDeliveryStore();
  const restaurant = useSettingsStore((s) => s.settings.name);
  const [error, setError] = useState<string | null>(null);
  // Com o cardápio já guardado no aparelho, mostra na hora e atualiza por trás
  const [loading, setLoading] = useState(() => isSupabaseConfigured && !useStockStore.getState().products.some((p) => p.active));

  useEffect(() => {
    document.title = `Cardápio | ${restaurant}`;
    document.querySelector('meta[name="description"]')?.setAttribute('content', `Peça online: ${BRAND.id === 'pontox' ? 'pizzas, hambúrgueres e batatas do' : 'espetos na brasa, porções e bebidas de'} ${restaurant}. Entrega ou retirada.`);
    if (BRAND.id === 'pontox') document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#5c1420');
  }, [restaurant]);

  useEffect(() => {
    const refreshSettings = () => void useSettingsStore.getState().loadRemoteSettings();
    refreshSettings();
    const load = () => loadPublicMenu().then(() => setError(null)).catch((e: Error) => setError(e.message)).finally(() => setLoading(false));
    void load();
    // Mantém disponibilidade de produtos atualizada
    // Arroz do dia e estoque lançados no painel chegam sozinhos; ao voltar para a tela, na hora
    const refresh = () => { refreshSettings(); void load(); };
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const menuTimer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearInterval(menuTimer); document.removeEventListener('visibilitychange', onVisible); };
  }, [loadPublicMenu]);

  // Status do pedido: atualiza sozinho (cliente não precisa recarregar a página)
  useLivePolling(refreshTrackingStatus, 5_000);

  if (loading) return <MenuSplash />;
  return (
    <>
      {error && <p role="alert" className="bg-[#FBEDED] px-5 py-3 text-[14px] text-[#9B2C2C]">{error}</p>}
      <PublicMenuApp />
    </>
  );
}
