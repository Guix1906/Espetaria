import { describe, expect, it } from 'vitest';
import { loadConfig, loadLogo } from '../config.js';
import { Receipt } from '../escpos.js';
import { buildTicket } from '../tickets.js';

const logo = loadLogo('assets/logo-sanduba.bin');
const GS_V0 = [0x1d, 0x76, 0x30, 0x00];
const hasImage = (buf) => buf.indexOf(Buffer.from(GS_V0)) >= 0;
const bill = { kind: 'BILL', sector: 'GRILL', origin: 'SALAO', order_number: 7, table_number: 3, items: [], payload: { items: [], total: 30 } };

describe('cupom com a marca do Sanduba', () => {
  it('a logo gerada existe e tem o tamanho certo', () => {
    expect(logo).toBeTruthy();
    const bytesPerRow = logo.readUInt16LE(0);
    const height = logo.readUInt16LE(2);
    expect(bytesPerRow * 8).toBeLessThanOrEqual(384); // cabe no papel de 58 mm também
    expect(logo.length).toBe(4 + bytesPerRow * height);
  });

  it('imprime a imagem em faixas GS v 0 com todos os pontos', () => {
    const r = new Receipt(48).image(logo);
    const buf = r.toBuffer();
    const bands = Math.ceil(logo.readUInt16LE(2) / 128);
    let count = 0;
    for (let i = buf.indexOf(Buffer.from(GS_V0)); i >= 0; i = buf.indexOf(Buffer.from(GS_V0), i + 1)) count += 1;
    expect(count).toBe(bands);
    expect(r.toText()).toContain('[ LOGO ]');
  });

  it('com LOGO_FILE: conta com a logo e o total em destaque; sem: igual à Sabor da Carne', () => {
    const sanduba = loadConfig({ LOGO_FILE: 'assets/logo-sanduba.bin', RESTAURANT_NAME: 'Sanduba do Del' });
    const withBrand = buildTicket(bill, { ...sanduba, templates: null });
    expect(hasImage(withBrand.toBuffer())).toBe(true);
    expect(withBrand.toText()).toContain('CONTA DA MESA 3');
    expect(withBrand.toText()).toMatch(/^ TOTAL +R\$ 30,00$/m);
    const partial = buildTicket({ ...bill, items: [{ name: 'Texas (+ Bacon, 2x Ovo)', quantity: 2, unit_price: 40 }], payload: { total: 80, paid: 30, people_count: 2 } }, { ...sanduba, templates: null }).toText();
    expect(partial).toMatch(/\+ Bacon\n +\+ 2x Ovo\n +40,00 cada/);
    expect(partial).toMatch(/^ FALTA PAGAR +R\$ 50,00$/m);
    expect(partial).not.toContain('pessoas');

    const sabor = loadConfig({ RESTAURANT_NAME: 'Espetaria Sabor da Carne' });
    const plain = buildTicket(bill, { ...sabor, templates: null });
    expect(hasImage(plain.toBuffer())).toBe(false);
    expect(plain.toText()).toContain('Espetaria Sabor da Carne');
  });

  it('arquivo de logo que não existe não derruba o programa', () => {
    expect(loadLogo('assets/nao-existe.bin')).toBeNull();
  });
});
