import { BRAND } from '../../lib/brand';

/**
 * Logo "p●nto" (MARCA.md, opção 2a): Jost 600, minúsculas, o "o" é o símbolo de alvo.
 * inverted: versão terracota clara sobre tinta (menu lateral escuro).
 */
export function PontoSymbol({ className = 'h-6 w-6', color = '#B5502E' }: { className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <circle cx="24" cy="24" r="17" fill="none" stroke={color} strokeWidth="7" />
      <circle cx="24" cy="24" r="6" fill={color} />
    </svg>
  );
}

export function PontoLogo({ size = 28, inverted = false }: { size?: number; inverted?: boolean }) {
  const accent = inverted ? '#E08A63' : '#B5502E';
  return (
    <span
      className={`inline-flex items-center font-semibold leading-none ${inverted ? 'text-canvas' : 'text-brand-500'}`}
      style={{ fontFamily: 'Jost, sans-serif', letterSpacing: '-0.04em', fontSize: size }}
      role="img"
      aria-label="Ponto"
    >
      p<PontoSymbol className="mx-[0.02em] h-[0.66em] w-[0.66em] translate-y-[0.07em]" color={accent} />nto
    </span>
  );
}

/** Logo do topo do painel (fundo escuro): nome do restaurante, quando ele tem marca própria. */
export function PanelLogo({ size = 28 }: { size?: number }) {
  if (BRAND.nameLogo) return <img src={BRAND.nameLogo} alt={BRAND.shortName} style={{ height: size * 1.4 }} className="w-auto" />;
  return <PontoLogo size={size} inverted />;
}

/** Logo em fundo claro (área do garçom): nome do restaurante com letras escuras, quando ele tem marca própria. */
export function LightLogo({ size = 22 }: { size?: number }) {
  if (BRAND.nameLogoDark) return <img src={BRAND.nameLogoDark} alt={BRAND.shortName} style={{ height: size * 1.4 }} className="w-auto" />;
  return <PontoLogo size={size} />;
}

export function BrandMark({ inverted = false }: { inverted?: boolean }) {
  if (inverted && BRAND.nameLogo) return <PanelLogo size={30} />;
  return <PontoLogo size={30} inverted={inverted} />;
}
