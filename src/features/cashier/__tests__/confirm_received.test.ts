import { describe, expect, it } from 'vitest';
import { canConfirmReceived } from '../confirmReceived';

const tab = { status: 'OPEN', payment_received_by: 'g-1', payment_received_method: 'PIX', payment_received_amount: 18, payment_received_notes: null } as const;

describe('encerrar com um toque o que o garçom recebeu', () => {
  it('vale quando o valor recebido é exatamente o que falta', () => {
    expect(canConfirmReceived(tab as never, 18)).toBe(true);
    expect(canConfirmReceived({ ...tab, payment_received_amount: 10.1 + 0.2 } as never, 10.3)).toBe(true);
  });

  it('conta que mudou depois passa pelo fechamento completo', () => {
    expect(canConfirmReceived(tab as never, 28)).toBe(false);
    expect(canConfirmReceived(tab as never, 10)).toBe(false);
    expect(canConfirmReceived(tab as never, 0)).toBe(false);
  });

  it('duas formas de pagamento (observação), sem forma ou sem recebimento também', () => {
    expect(canConfirmReceived({ ...tab, payment_received_notes: 'metade no cartão' } as never, 18)).toBe(false);
    expect(canConfirmReceived({ ...tab, payment_received_method: null } as never, 18)).toBe(false);
    expect(canConfirmReceived({ ...tab, payment_received_by: null } as never, 18)).toBe(false);
    expect(canConfirmReceived({ ...tab, status: 'CLOSED' } as never, 18)).toBe(false);
    expect(canConfirmReceived(undefined, 18)).toBe(false);
  });
});
