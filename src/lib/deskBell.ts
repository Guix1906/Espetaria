/**
 * Sininho de balcão: toque de pedido novo de entrega ou retirada no Sanduba (escolhido pelo dono em 30/12, entre quatro).
 * O som é desenhado aqui, sem arquivo para baixar. Os outros avisos sonoros continuam em audio.ts.
 */
import { create } from 'zustand';

/** Partes do som de um sino: múltiplo da nota, força e quanto demora para sumir (s). */
const PARTS = [[1, 1, 0.5], [2.76, 0.5, 0.3], [5.4, 0.25, 0.14]] as const;
/** Dois toques agudos: começo e duração (s). */
const STROKES = [[0, 1.2], [0.28, 1.6]] as const;
const NOTE = 1568;
export const BELL_SECONDS = 1.93;

export function renderBell(rate: number): Float32Array {
  const out = new Float32Array(Math.ceil(BELL_SECONDS * rate));
  for (const [at, length] of STROKES) {
    const start = Math.floor(at * rate);
    for (let i = 0; i < length * rate && start + i < out.length; i++) {
      const t = i / rate, edge = Math.min(1, t / 0.004, (length - t) / 0.008);
      let s = 0;
      for (const [ratio, force, fade] of PARTS) s += force * Math.exp(-t / fade) * Math.sin(2 * Math.PI * NOTE * ratio * t);
      out[start + i]! += s * edge;
    }
  }
  const peak = out.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  return out.map((v) => (v / peak) * 0.9);
}

let ctx: AudioContext | null = null;
let sound: AudioBuffer | null = null;
let playing: AudioBufferSourceNode | null = null;

/** O navegador só libera som depois de um toque na tela; no programa do computador já vem liberado. */
export function unlockBell() {
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined); } catch { /* aparelho sem som */ }
}
export function stopBell() { try { playing?.stop(); } catch { /* já tinha acabado */ } playing = null; }
export function ringBell() {
  unlockBell();
  if (!ctx || ctx.state === 'closed') return;
  try {
    if (!sound) { const wave = renderBell(ctx.sampleRate); sound = ctx.createBuffer(1, wave.length, ctx.sampleRate); sound.copyToChannel(wave, 0); }
    // Com o som ainda bloqueado, tocar agora faria os toques saírem todos juntos quando liberasse
    if (ctx.state !== 'running') return;
    stopBell();
    playing = ctx.createBufferSource(); playing.buffer = sound; playing.connect(ctx.destination); playing.start();
  } catch { /* sem som neste aparelho */ }
}

const KEY = 'ponto_sininho_delivery';
const saved = () => { try { return localStorage.getItem(KEY) !== 'desligado'; } catch { return true; } };
/** Ligado de fábrica; o sino do topo da tela desliga neste aparelho. */
export const useBellSwitch = create<{ on: boolean; toggle: () => void }>((set, get) => ({
  on: saved(),
  toggle: () => {
    const on = !get().on;
    try { localStorage.setItem(KEY, on ? 'ligado' : 'desligado'); } catch { /* vale até fechar */ }
    set({ on });
    if (on) ringBell(); else stopBell();
  },
}));
