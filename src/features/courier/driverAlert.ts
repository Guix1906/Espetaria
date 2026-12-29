/** Aviso de pedido novo no celular do entregador: dois toques curtos e vibração. O navegador só libera som depois de um toque na tela. */
let ctx: AudioContext | null = null;
export function unlockSound() {
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') void ctx.resume(); } catch { /* sem som neste aparelho */ }
}
export function alertNewOrder() {
  try { navigator.vibrate?.([220, 120, 220]); } catch { /* sem vibração */ }
  if (!ctx || ctx.state !== 'running') return;
  [0, 0.24].forEach((wait, i) => {
    const osc = ctx!.createOscillator(), gain = ctx!.createGain(), at = ctx!.currentTime + wait;
    osc.frequency.value = i ? 1175 : 880;
    gain.gain.setValueAtTime(0.0001, at); gain.gain.exponentialRampToValueAtTime(0.5, at + 0.02); gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
    osc.connect(gain).connect(ctx!.destination); osc.start(at); osc.stop(at + 0.22);
  });
}

/** Ids que ainda não tinham aparecido. Na primeira leitura não avisa: já estavam lá quando ele abriu a página. */
export function newIds(seen: Set<string> | null, now: string[]): string[] {
  return seen ? now.filter((id) => !seen.has(id)) : [];
}
