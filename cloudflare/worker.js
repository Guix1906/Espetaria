/**
 * Só roda quando o endereço pedido NÃO é um arquivo publicado (os arquivos saem direto, sem passar aqui).
 * Sem isto, um arquivo que ainda não chegou ao servidor (1 a 2 min depois de publicar) voltava como a página
 * inicial, com ordem de guardar por 1 ano: o aparelho ficava preso na logo e recarregar não resolvia (23/12).
 */
export const isFilePath = (pathname) => pathname.startsWith('/assets/') || /\.[a-z0-9]{2,12}$/i.test(pathname);

export default {
  async fetch(request, env) {
    if (isFilePath(new URL(request.url).pathname)) {
      return new Response('Arquivo não encontrado', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    return env.ASSETS.fetch(request);
  },
};
