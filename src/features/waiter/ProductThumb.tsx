import { useEffect, useState } from 'react';
import { optimizeThumbnailUrl, retryPhotoUrl } from '../../lib/imageOptimization';

/**
 * Miniatura do produto na tela de pedido: a mesma foto do cardápio digital.
 * Se falhar, tenta mais uma vez por um endereço novo (escapa de resposta ruim guardada no aparelho) e só então some.
 */
export function ProductThumb({ url, size, className = '' }: { url: string | null | undefined; size: number; className?: string }) {
  const src = optimizeThumbnailUrl(url, 112);
  const [retrySrc, setRetrySrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setRetrySrc(null); setFailed(false); }, [src]);
  if (!src || failed) return null;
  return (
    <img src={retrySrc ?? src} alt="" loading="lazy" decoding="async" width={size} height={size}
      className={`shrink-0 rounded-md object-cover pointer-events-none ${className}`}
      onError={() => { if (retrySrc) setFailed(true); else setRetrySrc(retryPhotoUrl(src)); }} />
  );
}
