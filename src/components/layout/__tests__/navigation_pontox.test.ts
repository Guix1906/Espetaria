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
});
