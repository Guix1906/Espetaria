import { expect, it } from 'vitest';
import { retryPhotoUrl } from '../imageOptimization';

it('segunda tentativa da foto usa um endereço novo', () => {
  expect(retryPhotoUrl('/menu-sanduba/x.webp', 5)).toBe('/menu-sanduba/x.webp?r=5');
  expect(retryPhotoUrl('https://a.b/x.jpg?w=1', 5)).toBe('https://a.b/x.jpg?w=1&r=5');
  expect(retryPhotoUrl('data:image/png;base64,AA', 5)).toBe('data:image/png;base64,AA');
});
