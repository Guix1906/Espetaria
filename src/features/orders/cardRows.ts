import { useSyncExternalStore } from 'react';

/** Acompanha a largura da tela. No servidor (testes) vale como tela pequena. */
export function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

interface CardSize { items: { product_name: string; notes?: string | null; doneness?: string | null; addedAt?: string }[]; delivery: boolean }

const LINE_CHARS = 36;
/** Altura aproximada do cartão, em linhas: cabeçalho e botão, mais os itens e o endereço com o pagamento. */
export function cardLines({ items, delivery }: CardSize): number {
  const text = items.reduce((sum, i) => sum + Math.ceil((i.product_name.length + (i.notes?.length ?? 0) + (i.doneness ? 12 : 0) + 3) / LINE_CHARS) + (i.addedAt ? 1 : 0), 0);
  return 4 + text + (delivery ? 2 : 0);
}

/**
 * Duas fileiras em "Em produção" (02/01): cada cartão, na ordem, vai para a fileira mais curta. Assim os mais novos ficam sempre
 * em cima e nenhuma fileira sobra vazia.
 */
export function splitRows<T extends { lines: number }>(cards: T[], rows: number): T[][] {
  const out = Array.from({ length: rows }, () => ({ lines: 0, cards: [] as T[] }));
  cards.forEach((card) => {
    const shortest = out.reduce((a, b) => (b.lines < a.lines ? b : a));
    shortest.cards.push(card);
    shortest.lines += card.lines;
  });
  return out.map((row) => row.cards);
}
