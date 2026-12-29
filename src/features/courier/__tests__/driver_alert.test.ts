import { expect, it } from 'vitest';
import { newIds } from '../driverAlert';

it('avisa só do que é novo, e nunca ao abrir a página', () => {
  expect(newIds(null, ['novo:a', 'pronto:b'])).toEqual([]);
  expect(newIds(new Set(['novo:a']), ['novo:a', 'novo:c'])).toEqual(['novo:c']);
  // O mesmo pedido avisa de novo quando fica pronto
  expect(newIds(new Set(['novo:a']), ['pronto:a'])).toEqual(['pronto:a']);
});
