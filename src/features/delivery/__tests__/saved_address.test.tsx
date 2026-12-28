import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SandubaCheckout } from '../sanduba/SandubaCheckout';
import { mobileDigits, readSavedAddress } from '../sanduba/useSavedAddress';

const saved = { street: 'Rua E••• I•••', neighborhood: 'Centro' };
const checkout = (extra: object) => renderToStaticMarkup(<SandubaCheckout {...({
  cart: [], subtotal: 30, fee: 3, feeKnown: true, total: 33, mode: 'DELIVERY', modes: [{ id: 'DELIVERY', label: 'Entrega' }], onMode: vi.fn(), eta: '40 min', tableMode: false, dinePayment: null,
  customer: { name: 'Ana', phone: '(99) 90000-0001', neighborhood: '', street: '', number: '', complement: '', reference: '', courierNote: '' }, saveCustomer: vi.fn(), maskPhone: (v: string) => v, validPhone: () => true,
  zones: [{ name: 'Centro', fee: 3 }], payments: [], payment: 'PIX', onPayment: vi.fn(), cashFields: null, isOpen: true, sending: false, error: null, onBack: vi.fn(), onSend: vi.fn(), ...extra,
} as unknown as Parameters<typeof SandubaCheckout>[0])} />);

describe('endereço pelo WhatsApp no cardápio do Sanduba', () => {
  it('oferece o endereço resumido e ainda deixa digitar outro', () => {
    const html = checkout({ saved });
    expect(html).toContain('Entregar no mesmo endereço?');
    expect(html).toContain('Rua E••• I•••');
    expect(html).toContain('Entregar neste endereço');
    expect(html).toContain('id="pm-street"');
  });

  it('escolhido, some o formulário de endereço e fica o recado para o entregador', () => {
    const html = checkout({ saved, usingSaved: true });
    expect(html).toContain('Vamos entregar em');
    expect(html).toContain('Usar outro endereço');
    expect(html).not.toContain('id="pm-street"');
    expect(html).not.toContain('id="pm-neighborhood"');
    expect(html).toContain('id="pm-courierNote"');
  });

  it('retirada ou número sem endereço: tela de sempre', () => {
    expect(checkout({ saved: null })).not.toContain('sd-saved');
    expect(checkout({ saved, mode: 'PICKUP' })).not.toContain('sd-saved');
  });

  it('número com ou sem 55; resposta vazia não vira endereço', () => {
    expect(mobileDigits('+55 (99) 90000-0001')).toBe('99900000001');
    expect(readSavedAddress(null)).toBeNull();
    expect(readSavedAddress({ street: 'Rua', neighborhood: null })).toBeNull();
    expect(readSavedAddress(saved)).toEqual(saved);
  });

  it('banco: visitante não lê a tabela nem o endereço completo', () => {
    const sql = readFileSync(resolve(__dirname, '../../../../supabase/pontox/032_endereco_pelo_numero.sql'), 'utf8');
    expect(sql).toContain('REVOKE ALL ON pontox.customer_addresses FROM anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON FUNCTION pontox.saved_address_of(text) FROM PUBLIC, anon, authenticated');
    expect(sql).toMatch(/get_saved_address[\s\S]*mask_street\(s\.street\)/);
    expect(sql).not.toMatch(/INSERT INTO/i); // nenhum dado de cliente no GitHub
  });
});
