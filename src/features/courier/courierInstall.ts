/**
 * Aplicativo "Entregas" do motoboy (29/12): antes, instalar a página dele instalava o SISTEMA, que abria na tela de entrada.
 * O index.html já deixa o endereço em /entregador e troca o manifesto; aqui fica a chave guardada e o botão de instalar.
 * Android: o aplicativo abre em /entregador e usa a chave guardada. iPhone: não divide o armazenamento com o Safari,
 * então vai sem manifesto e o ícone guarda o endereço inteiro, com a chave.
 */
const KEY = 'sanduba.entregador.chave';
export const DRIVER_ROUTE = /^#\/entregador(?=\/|\?|$)/;

export const savedDriverKey = () => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
export const saveDriverKey = (key: string) => { try { if (key) localStorage.setItem(KEY, key); } catch { /* sem armazenamento: o link continua funcionando */ } };

/** Chave do endereço; sem ela (aplicativo instalado no Android), a guardada no aparelho. */
export const driverKeyFrom = (hash: string, saved: string) => (DRIVER_ROUTE.test(hash) ? hash.replace(DRIVER_ROUTE, '').replace(/^\//, '').split(/[?/]/)[0] : '') || saved;

export type InstallWay = 'done' | 'button' | 'iphone' | 'menu';
export function installWay(userAgent: string, touchMac: boolean, standalone: boolean, ready: boolean): InstallWay {
  if (standalone) return 'done';
  if (/iPhone|iPad|iPod/.test(userAgent) || touchMac) return 'iphone';
  return ready ? 'button' : 'menu';
}

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const holder = () => window as unknown as { __instalar?: InstallEvent | null };
export const installReady = () => !!holder().__instalar;
export async function askInstall(): Promise<boolean> {
  const event = holder().__instalar;
  if (!event) return false;
  holder().__instalar = null;
  await event.prompt();
  return (await event.userChoice).outcome === 'accepted';
}
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
