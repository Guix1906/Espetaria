import { BRAND } from '../../../lib/brand';
import type { Product } from '../../../types/domain';
import { goodPhoto, pizzaBackground } from './art';

const FLIGHT_MS = 760;
const PIE = 292; // tamanho da .sd-pie no CSS

/** Centro e tamanho finais do círculo da sacola, mesmo com a barra ainda subindo (primeiro item). */
function bagTarget(badge: HTMLElement) {
  const box = badge.closest<HTMLElement>('.sd-barbox');
  const rising = box ? new DOMMatrixReadOnly(getComputedStyle(box).transform).m42 : 0;
  const rect = badge.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 - rising, size: badge.offsetHeight };
}

/** A foto que vai voar: a pizza montada, com todos os sabores, ou a foto do item em círculo. */
function picture(product: Product, pizza: boolean, pie: HTMLElement | null, size: number): HTMLElement {
  const slice = !!pie?.querySelector('[style*="scale(1.7)"]');
  if (pizza && pie && !slice && !pie.querySelector('.sd-none')) {
    const copy = pie.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('.is-new').forEach((el) => el.classList.remove('is-new'));
    copy.style.cssText = `left:0;top:0;margin:0;transition:none;transform-origin:0 0;transform:scale(${size / PIE})`;
    return copy;
  }
  const photo = document.createElement('div');
  photo.className = 'sd-fly-photo';
  photo.style.backgroundImage = pizza ? pizzaBackground(product) : `url("${(goodPhoto(product) ?? BRAND.logo).replace(/["\\\n]/g, encodeURIComponent)}")`;
  return photo;
}

/**
 * O item escolhido rola até o círculo da sacola e encaixa nele (só enfeite: some sozinho e respeita movimento reduzido).
 * Chamar ANTES de fechar a janela: a pizza sai do lugar em que está. Cada eixo tem a sua animação, só com `transform`,
 * para o caminho sair curvo e o giro não ser recalculado pelo navegador no meio.
 */
export function flyToBag(product: Product, pizza: boolean) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('animate' in Element.prototype)) return;
  const pie = document.querySelector<HTMLElement>('.sd-sheet .sd-pie');
  const source = (pie ?? document.querySelector<HTMLElement>('.sd-sheet .sd-photo'))?.getBoundingClientRect();
  // Janela rolada até os sabores: a pizza não está à vista, então nasce no alto da tela
  const visible = !!source && source.top + source.height / 2 > 40;
  const size = pie && source && visible ? source.width : 156;
  const from = visible ? { x: source!.left + source!.width / 2, y: source!.top + source!.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight * 0.3 };

  const layer = (name: string) => { const el = document.createElement('div'); el.className = name; return el; };
  const moveX = layer('sd-fly'), moveY = layer('sd-fly-y'), resize = layer('sd-fly-size'), roll = layer('sd-fly-roll');
  for (const el of [resize, roll]) { el.style.width = `${size}px`; el.style.height = `${size}px`; }
  moveX.style.left = `${from.x - size / 2}px`;
  moveX.style.top = `${from.y - size / 2}px`;
  roll.append(picture(product, pizza, pie, size));
  resize.append(roll); moveY.append(resize); moveX.append(moveY); document.body.append(moveX);

  let tries = 0;
  const start = () => {
    const badge = document.querySelector<HTMLElement>('.sd-bar .sd-n');
    if (!badge) { if (++tries < 12) requestAnimationFrame(start); else moveX.remove(); return; }
    const to = bagTarget(badge);
    // O número só aparece quando a pizza chega
    badge.getAnimations().forEach((a) => a.cancel());
    badge.style.color = 'transparent';
    const timing = (easing: string): KeyframeAnimationOptions => ({ duration: FLIGHT_MS, easing, fill: 'forwards' });
    const end = to.size / size;
    if (!visible) moveX.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: 'ease-out' });
    moveX.animate([{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(${to.x - from.x}px,0,0)` }], timing('cubic-bezier(.45,.05,.4,1)'));
    // Sobe um pouco antes de cair
    moveY.animate([{ transform: 'translate3d(0,0,0)' }, { transform: `translate3d(0,${to.y - from.y}px,0)` }], timing('cubic-bezier(.5,-.22,.5,1)'));
    resize.animate([{ transform: 'scale(1)' }, { transform: `scale(${end})` }], timing('cubic-bezier(.45,0,.35,1)'));
    // Vai para a esquerda, então rola para a esquerda
    const flight = roll.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(-540deg)' }], timing('cubic-bezier(.4,.1,.4,1)'));

    let landed = false;
    const land = () => {
      if (landed) return;
      landed = true;
      badge.style.color = '';
      const now = document.querySelector<HTMLElement>('.sd-bar .sd-n');
      now?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-in-out' });
      // A pizza some por cima do número, crescendo junto com ele
      const fade = moveX.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out', fill: 'forwards' });
      fade.finished.catch(() => undefined).finally(() => moveX.remove());
      window.setTimeout(() => moveX.remove(), 600);
    };
    flight.finished.then(land, land);
    window.setTimeout(land, FLIGHT_MS + 500); // aba em segundo plano: a animação pode não terminar
  };
  requestAnimationFrame(start);
}
