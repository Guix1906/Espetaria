import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const WAITER_FOOTER_ID = 'waiter-footer';

/**
 * Barra de baixo do celular do garçom (menu ou "Enviar"). Ocupa um lugar de verdade no fim da tela, em vez de
 * flutuar: flutuando, o Safari 26+ deixava a barra deslocada depois de fechar o teclado e o Enviar saía cortado.
 */
export function WaiterFooter({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById(WAITER_FOOTER_ID)), []);
  if (typeof document === 'undefined') return <>{children}</>; // HTML estático (testes)
  return slot ? createPortal(children, slot) : null;
}
