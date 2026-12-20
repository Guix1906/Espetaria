import React from 'react';
import { BRAND } from '../../lib/brand';

interface BrandLoaderProps {
  /** Texto discreto abaixo da logo girando. */
  label?: string;
  /** Tamanho do medalhão em px (padrão 88). */
  size?: number;
  /** Ocupa a altura mínima da tela toda (para rotas iniciais/splash). */
  fullScreen?: boolean;
  /** Fundo escuro (usado no cardápio digital). */
  dark?: boolean;
  className?: string;
}

/**
 * Loader 3D com a logo do Sanduba do Del girando e flutuando como um medalhão.
 * Para a Espetaria Sabor da Carne, mantém o texto discreto de carregamento.
 */
export const BrandLoader: React.FC<BrandLoaderProps> = ({
  label = 'Carregando...',
  size = 88,
  fullScreen = false,
  dark = false,
  className = '',
}) => {
  if (BRAND.id !== 'pontox') {
    return (
      <p
        className={`${fullScreen ? 'flex min-h-screen items-center justify-center' : 'py-16 text-center'} text-sm text-ink-muted ${className}`}
        role="status"
      >
        {label}
      </p>
    );
  }

  return (
    <div
      role="status"
      aria-label={label}
      className={`flex flex-col items-center justify-center gap-4 ${fullScreen ? 'min-h-screen' : 'py-14'} ${dark ? 'bg-[#0B1120] text-slate-200' : 'text-ink-muted'} ${className}`}
    >
      <div className="del-loader-stage" style={{ width: size, height: size }}>
        <div className="del-loader-float">
          <div className="del-loader-coin" style={{ width: size, height: size }}>
            {/* Face frontal */}
            <img
              src={BRAND.logo}
              alt={BRAND.name}
              width={size}
              height={size}
              className="del-loader-face del-loader-front"
            />
            {/* Borda dourada 3D intermediária */}
            <div className="del-loader-rim" aria-hidden="true" />
            {/* Face traseira */}
            <img
              src={BRAND.logo}
              alt=""
              aria-hidden="true"
              width={size}
              height={size}
              className="del-loader-face del-loader-back"
            />
          </div>
        </div>
        <div className={`del-loader-shadow ${dark ? 'del-loader-shadow-dark' : ''}`} aria-hidden="true" />
      </div>
      {label && (
        <span className={`text-sm font-medium tracking-wide ${dark ? 'text-amber-300/90' : 'text-ink-muted'}`}>
          {label}
        </span>
      )}
    </div>
  );
};
