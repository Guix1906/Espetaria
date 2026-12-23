import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(React as any).useSyncExternalStore = (_subscribe: any, getSnapshot: () => any) => getSnapshot();

vi.mock('../../../lib/brand', () => ({
  BRAND: {
    id: 'pontox',
    name: 'Sanduba do Del',
    shortName: 'Sanduba do Del',
    logo: '/brand/logo-sanduba-do-del-288.webp',
    tagline: 'Restaurante desde 2004',
  },
}));

import { ShiftOpenModal } from '../ShiftOpenModal';
import { useAuthStore } from '../../../stores/useAuthStore';
import { useStockStore } from '../../../stores/useStockStore';
import { FeedbackProvider } from '../../../components/ui/FeedbackProvider';
import { ConfirmDialogProvider } from '../../../components/ui/ConfirmDialog';
import type { Product } from '../../../types/domain';

const NOW = new Date().toISOString();

const sampleProduct = (overrides: Partial<Product>): Product => ({
  id: 'prod-1',
  category_id: 'cat-1',
  name: 'À la carte filé à parmegiana',
  description: null,
  image_url: null,
  price: 89.9,
  type: 'PORCAO',
  sector: 'KITCHEN',
  tracks_stock: false,
  allows_doneness: false,
  allows_notes: true,
  is_cubas: false,
  portions_per_cuba: 1,
  low_stock_threshold: 0,
  available: true,
  active: true,
  display_order: 1,
  created_at: NOW,
  updated_at: NOW,
  ...overrides,
});

describe('ShiftOpenModal adaptado ao Sanduba do Del', () => {
  beforeEach(() => {
    useAuthStore.setState({
      isAuthenticated: true,
      isInitializing: false,
      currentProfile: {
        id: 'mgr-1',
        name: 'Gerente Sanduba',
        email: 'gerente@pontox.com',
        role: 'GERENTE',
        is_active: true,
        created_at: NOW,
        updated_at: NOW,
      },
    });
    useStockStore.setState({
      categories: [
        { id: 'cat-1', name: 'Carnes', display_order: 1, active: true, created_at: NOW },
        { id: 'cat-2', name: 'Bebidas', display_order: 2, active: true, created_at: NOW },
      ],
      products: [
        sampleProduct({ id: 'p-1', name: 'À la carte filé à parmegiana', available: true }),
        sampleProduct({ id: 'p-2', category_id: 'cat-2', name: 'Cerveja Heineken 600 ml', sector: 'BAR', available: false }),
      ],
    });
  });

  it('não exibe seleção de arroz nem abas de espetos/acompanhamentos no Sanduba do Del', () => {
    const html = renderToStaticMarkup(
      <FeedbackProvider>
        <ConfirmDialogProvider>
          <ShiftOpenModal isOpen={true} onClose={vi.fn()} />
        </ConfirmDialogProvider>
      </FeedbackProvider>
    );

    expect(html).toContain('Abrir turno');
    expect(html).toContain('Responsável:');
    expect(html).toContain('Gerente Sanduba');
    expect(html).toContain('Cardápio de hoje — itens em falta (opcional)');
    expect(html).toContain('Cerveja Heineken 600 ml');
    expect(html).toContain('Reativar');
    expect(html).not.toContain('Quais arrozes tem hoje?');
    expect(html).not.toContain('Espetos (');
    expect(html).not.toContain('Acompanhamentos (');
    expect(html).not.toContain('Preencher todos com 20 un.');
  });
});
