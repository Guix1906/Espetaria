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
    name: 'Sanduba do Del',
    shortName: 'Sanduba do Del',
    logo: '/brand/logo-sanduba-do-del-288.webp',
    tagline: 'O melhor pra você!',
    wideLogo: '/brand/logo-sanduba-do-del.webp',
    nameLogo: '/brand/logo-sanduba-do-del.webp',
    nameLogoDark: '/brand/logo-sanduba-do-del.webp',
  },
};

const requested = (import.meta.env.VITE_BRAND as string | undefined)?.trim() as BrandId | undefined;

export const BRAND: Brand = (requested && BRANDS[requested]) || BRANDS.sabor;
