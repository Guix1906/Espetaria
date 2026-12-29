import { Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { askInstall, installReady, installWay, isStandalone } from './courierInstall';

/** Página do motoboy: como pôr "Entregas" na tela inicial. Some depois de instalado. */
export function InstallHint() {
  const [ready, setReady] = useState(installReady);
  const [installed, setInstalled] = useState(isStandalone);
  useEffect(() => {
    const on = () => setReady(installReady()), done = () => setInstalled(true);
    window.addEventListener('instalar-pronto', on);
    window.addEventListener('appinstalled', done);
    return () => { window.removeEventListener('instalar-pronto', on); window.removeEventListener('appinstalled', done); };
  }, []);
  const way = installWay(navigator.userAgent, navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1, installed, ready);
  if (way === 'done') return null;
  if (way === 'button') return <button type="button" className="sd-ghost mt-3" onClick={() => void askInstall().then((ok) => { setReady(false); if (ok) setInstalled(true); })}><Smartphone className="sd-ic mr-2" aria-hidden="true" />Instalar no celular</button>;
  return <p className="cm-hint">{way === 'iphone' ? 'Para deixar na tela inicial: abra no Safari, toque em Compartilhar e em "Adicionar à Tela de Início".' : 'Para deixar na tela inicial: toque nos três pontinhos do navegador e em "Adicionar à tela inicial" ou "Instalar aplicativo".'}</p>;
}
