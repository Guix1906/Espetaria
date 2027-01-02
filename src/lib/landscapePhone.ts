import { useEffect } from 'react';

/**
 * Celular deitado = tela de notebook (Sanduba, 02/01, pedido do dono, que acompanha a loja pelo celular).
 * O navegador monta a página com 1024 px de largura e encolhe para caber, então TODA tela do painel usa o desenho do
 * computador (`lg:`), sem regra própria. Em pé volta ao normal. O que muda por causa da altura pequena está em
 * index.css, `html[data-deitado]`.
 */
export const LANDSCAPE_WIDTH = 1024;
// Sem "cover": o iPhone deixa a câmera fora da página, senão ela cobriria o menu
const LANDSCAPE_VIEWPORT = `width=${LANDSCAPE_WIDTH}`;

export interface ScreenInfo { width: number; height: number; touch: boolean; landscape: boolean }

/** Tablet deitado (1024 ou mais) e computador já têm a largura: não precisam. */
export const isLandscapePhone = ({ width, height, touch, landscape }: ScreenInfo) => touch && landscape && Math.max(width, height) < LANDSCAPE_WIDTH;

/** O giro vem do aparelho, não do tamanho da página: o teclado aberto deixa a página mais larga que alta. */
function readScreen(): ScreenInfo {
  const type = window.screen.orientation?.type;
  const angle = (window as unknown as { orientation?: number }).orientation;
  const landscape = type ? type.startsWith('landscape') : typeof angle === 'number' ? Math.abs(angle) === 90 : window.matchMedia('(orientation: landscape)').matches;
  return { width: window.screen.width, height: window.screen.height, touch: navigator.maxTouchPoints > 0, landscape };
}

export function useLandscapeDesktop(on: boolean) {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!on || !meta) return undefined;
    const upright = meta.content;
    const root = document.documentElement;
    const apply = (lying: boolean) => {
      // O atributo vai antes: mudar a largura já faz as telas se medirem de novo
      if (lying) root.dataset.deitado = ''; else delete root.dataset.deitado;
      const next = lying ? LANDSCAPE_VIEWPORT : upright;
      if (meta.content !== next) meta.content = next;
    };
    const check = () => apply(isLandscapePhone(readScreen()));
    check();
    const turn = window.screen.orientation;
    turn?.addEventListener?.('change', check);
    window.addEventListener('orientationchange', check);
    window.addEventListener('resize', check);
    return () => {
      turn?.removeEventListener?.('change', check);
      window.removeEventListener('orientationchange', check);
      window.removeEventListener('resize', check);
      apply(false);
    };
  }, [on]);
}
