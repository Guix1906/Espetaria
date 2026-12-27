/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';

const buildTime = new Date().toISOString();

export default defineConfig(({ mode }) => {
  // Loja do build: "pontox" = Sanduba do Del (nome e ícone próprios); qualquer outro valor = Sabor da Carne
  const isSanduba = loadEnv(mode, process.cwd(), 'VITE_').VITE_BRAND?.trim() === 'pontox';
  return {
  define: {
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
  },
  plugins: [
    react(),
    ...(isSanduba ? [{
      name: 'sanduba-index-html',
      transformIndexHtml: {
        order: 'pre' as const,
        handler: (html: string) => html
          .replace('type="image/svg+xml" href="/favicon.svg"', 'type="image/webp" href="/brand/logo-sanduba-do-del-288.webp"')
          .replace('href="/apple-touch-icon.png"', 'href="/brand/sanduba-icone-apple-180.png"')
          .replace('Gestão operacional da Espetaria Sabor da Carne', 'Gestão operacional do Sanduba do Del')
          .replace('family=Urbanist:wght@400;500;600;700', 'family=Gloock&family=Urbanist:wght@400;500;600;700;800')
          .replace('name="theme-color" content="#B5502E"', 'name="theme-color" content="#111111"')
          .replace('<title>Ponto</title>', '<title>Sanduba do Del</title>'),
      },
    }] : []),
    {
      name: 'build-version-generator',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({
            buildTime,
            timestamp: Date.now(),
          }),
        });
      },
    },
    {
      name: 'cardapio-modulepreload',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler(_html, ctx) {
          const bundle = ctx.bundle;
          if (!bundle) return;
          const page = Object.values(bundle).find((item) => item.type === 'chunk' && item.facadeModuleId?.endsWith('PublicMenuPage.tsx'));
          if (!page) return;
          const files = new Set<string>();
          const walk = (name: string) => {
            const item = bundle[name];
            if (files.has(name) || !item || item.type !== 'chunk' || item.isEntry) return;
            files.add(name);
            item.imports.forEach(walk);
          };
          walk(page.fileName);
          const urls = JSON.stringify([...files].map((file) => `/${file}`));
          return [{ tag: 'script', injectTo: 'head' as const, children: `if(/^\\/cardapio\\/?$/.test(location.pathname)){${urls}.forEach(function(u){var l=document.createElement('link');l.rel='modulepreload';l.href=u;document.head.appendChild(l)})}` }];
        },
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      // Quem registra é src/lib/pwaUpdate.ts, que espera o garçom terminar antes de recarregar
      injectRegister: false,
      includeAssets: isSanduba ? ['brand/sanduba-icone-apple-180.png', 'brand/logo-sanduba-do-del-288.webp'] : ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: isSanduba ? 'Sanduba do Del' : 'Ponto — Sabor da Carne',
        short_name: isSanduba ? 'Sanduba do Del' : 'Ponto',
        description: isSanduba ? 'Sistema de gestão do Sanduba do Del' : 'Sistema Integrado de Gestão Operacional para Espetaria',
        theme_color: isSanduba ? '#111111' : '#B5502E',
        background_color: isSanduba ? '#111111' : '#F5EFE6',
        display: 'standalone',
        orientation: 'any',
        icons: isSanduba ? [
          { src: '/brand/sanduba-icone-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/brand/sanduba-icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/brand/sanduba-icone-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ] : [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      // Nova versão assume imediatamente e limpa versões antigas
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,json}'],
        // Ícones do Sanduba não são baixados nos aparelhos da Sabor da Carne
        // nem o mapa da entrega nos da equipe: quem usa é o cliente e o motoboy, sempre pela internet
        globIgnores: ['**/node_modules/**/*', 'mapa/**', 'assets/v2-maplibre*', ...(isSanduba ? [] : ['brand/sanduba-icone-*'])],
        // Fotos dos produtos (Supabase Storage ou outro link): ficam guardadas no aparelho e abrem na hora
        runtimeCaching: [{
          urlPattern: ({ request }) => request.destination === 'image',
          handler: 'StaleWhileRevalidate',
          options: {
            // "-2": larga o que estava guardado antes. Foto que falta no site devolve a página inicial (200, HTML):
            // sem a conferência do tipo, essa página ficava guardada no lugar da foto
            cacheName: 'product-images-2',
            expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
            plugins: [{
              cacheWillUpdate: async ({ response }) =>
                (response.type === 'opaque' || (response.status === 200 && (response.headers.get('content-type') || '').startsWith('image/')) ? response : null),
            }],
          },
        }],
        // O cardápio do cliente vem sempre do site, nunca da cópia guardada pelo painel
        navigateFallbackDenylist: [/^\/cardapio/],
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  // "v2-": nomes novos para largar os arquivos que ficaram guardados errados nos aparelhos (23/12, ver cloudflare/worker.js)
  build: { rollupOptions: { output: { entryFileNames: 'assets/v2-[name]-[hash].js', chunkFileNames: 'assets/v2-[name]-[hash].js', assetFileNames: 'assets/v2-[name]-[hash][extname]' } } },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: { 
    port: 3002, 
    strictPort: true,
    host: true,
    watch: {
      ignored: ['**/.interface-work/**', '**/browser-profile/**']
    }
  },
  test: {
    // Nunca usar o Supabase real (.env) durante os testes
    env: {
      VITE_SUPABASE_URL: '',
      VITE_SUPABASE_ANON_KEY: '',
    },
  },
  preview: {
    port: 3002,
    strictPort: true,
  },
  };
});
