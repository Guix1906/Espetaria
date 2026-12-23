import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error arquivo JavaScript puro publicado na Cloudflare
import worker, { isFilePath } from '../../cloudflare/worker.js';

describe('arquivo que ainda não chegou ao servidor', () => {
  it('devolve 404 sem guardar, em vez da página inicial', async () => {
    const fetchAsset = vi.fn();
    const response: Response = await worker.fetch(new Request('https://loja.test/assets/v2-Tela-abc123.js'), { ASSETS: { fetch: fetchAsset } });
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it('as telas do sistema continuam abrindo a página inicial', async () => {
    const fetchAsset = vi.fn().mockResolvedValue(new Response('ok'));
    await worker.fetch(new Request('https://loja.test/cardapio'), { ASSETS: { fetch: fetchAsset } });
    expect(fetchAsset).toHaveBeenCalledTimes(1);
    expect(['/', '/cardapio', '/cardapio/'].some(isFilePath)).toBe(false);
    expect(['/assets/x.js', '/sw.js', '/menu-sanduba/texas.webp'].every(isFilePath)).toBe(true);
  });

  it('as duas lojas publicam com o worker', () => {
    for (const file of ['wrangler.jsonc', 'wrangler.pontox.jsonc']) {
      const config = readFileSync(file, 'utf8');
      expect(config).toContain('"main": "./cloudflare/worker.js"');
      expect(config).toContain('"binding": "ASSETS"');
    }
  });
});
