import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/brand', () => ({ BRAND: { id: 'pontox', name: 'Sanduba do Del', shortName: 'Sanduba do Del', logo: '', tagline: '' } }));

import { tabsForRole } from '../navigation';

describe('Menu do Sanduba do Del', () => {
  it('tem Notas fiscais e não tem Auditoria', () => {
    for (const role of ['MASTER', 'GERENTE'] as const) {
      expect(tabsForRole(role)).toContain('fiscal');
      expect(tabsForRole(role)).not.toContain('audit');
    }
  });

  it('Clientes aparece para quem atende, não para o garçom', () => {
    for (const role of ['MASTER', 'GERENTE', 'CAIXA'] as const) expect(tabsForRole(role)).toContain('customers');
    expect(tabsForRole('GARCOM')).not.toContain('customers');
  });
});
