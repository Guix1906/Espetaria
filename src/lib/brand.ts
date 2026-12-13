/**
 * Identidade de cada restaurante que usa o sistema. Escolhida no build pela VITE_BRAND
 * (padrão "sabor" = Espetaria Sabor da Carne, sem nenhuma mudança).
 */
export type BrandId = 'sabor' | 'pontox';

interface Brand {
  id: BrandId;
  /** Nome completo (cupom, resumo do turno, avisos). */
  name: string;
  /** Nome curto (rodapé do cupom). */
  shortName: string;
  /** Logo redonda do cardápio digital e da página de acompanhamento. */
  logo: string;
  /** Frase abaixo do nome no cardápio digital. */
  tagline: string;
  /** Logo horizontal com letras claras (tela de entrada). */
  wideLogo?: string;
  /** Só o nome (letras claras), para o topo do painel escuro. */
  nameLogo?: string;
  /** Só o nome com letras escuras, para fundo claro (área do garçom). */
  nameLogoDark?: string;
}

const BRANDS: Record<BrandId, Brand> = {
  sabor: {
    id: 'sabor',
    name: 'Espetaria Sabor da Carne',
    shortName: 'Sabor da Carne',
    logo: '/brand/logo-sabor-da-carne-288.webp',
    tagline: 'Espetos na brasa',
  },
  pontox: {
    id: 'pontox',
    name: 'Restaurante Ponto X',
    shortName: 'Ponto X',
    logo: '/brand/logo-ponto-x.svg',
    tagline: 'Restaurante desde 2004',
    wideLogo: '/brand/logo-ponto-x-horizontal.webp',
    nameLogo: '/brand/logo-ponto-x-nome.png',
    nameLogoDark: '/brand/logo-ponto-x-nome-escuro.png',
  },
};

const requested = (import.meta.env.VITE_BRAND as string | undefined)?.trim() as BrandId | undefined;

export const BRAND: Brand = (requested && BRANDS[requested]) || BRANDS.sabor;
