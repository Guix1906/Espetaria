import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FiscalError, canIssue, currentNotes, issueBatch, noteLabel, type FiscalNote } from '../../features/fiscal/fiscalNotes';
import { issuerText } from '../../features/settings/FiscalIssuerCard';

let nf: any;
beforeAll(async () => {
  nf = await import(/* @vite-ignore */ resolve(__dirname, '../../../supabase/functions/nota-fiscal/logic.ts'));
});

const categories = [
  { id: 'pizza', name: 'Pizzas', ncm: '1905.90.90', cfop: '5102', csosn: '102', origin: '0' },
  { id: 'ruim', name: 'Sem código', ncm: '19', cfop: '5102', csosn: '102', origin: '0' },
];
const config = (extra = {}) => nf.readConfig({ categories, productCategoryMap: { p1: 'pizza', p2: 'pizza', p3: 'ruim' }, ...extra });
const mesa = {
  code: 'Mesa 5', isDelivery: false, serviceFee: 0, deliveryFee: 0, discount: 0,
  items: [{ product_id: 'p1', name: 'Pizza Pequena: Lampião', quantity: 1, unitPrice: 60 }, { product_id: 'p2', name: 'Coca', quantity: 2, unitPrice: 7.5 }],
  payments: [{ method: 'DINHEIRO', amount: 25 }, { method: 'PIX', amount: 50 }],
};
const entrega = { ...mesa, code: '#12', isDelivery: true, deliveryFee: 5, payments: [{ method: 'PIX', amount: 80, online: true }], customer: { name: 'Ana', street: 'Rua A', number: '', neighborhood: 'Centro' } };
const CPF = '111.444.777-35';

/** Total que a SEFAZ calcula a partir dos itens. */
const totalOf = (p: any) => Math.round(p.items.reduce((s: number, i: any) => s + i.valorTotal - (i.desconto ?? 0) + (i.outrasDespesas ?? 0) + (i.valorFrete ?? 0), 0) * 100) / 100;

describe('NFC-e do Sanduba pela Notaas', () => {
  it('mesa vira uma nota de balcão, com impostos e os dois pagamentos', () => {
    const { payload, total } = nf.buildNfce(mesa, config());
    expect(total).toBe(75);
    expect(payload).toMatchObject({ modelo: 65, presencaComprador: 1, pagamentos: [{ tipoPagamento: '01', valor: 25 }, { tipoPagamento: '20', valor: 50 }] });
    expect(payload.items[0]).toMatchObject({ ncm: '19059090', cfop: '5102', csosn: '102', origem: 0, valorTotal: 60 });
    expect(payload).not.toHaveProperty('dest');
    expect(payload).not.toHaveProperty('serie');
    expect(nf.buildNfce(mesa, config({ series: '7' })).payload.serie).toBe(7);
  });

  it('taxa e desconto são repartidos e a soma fecha no centavo', () => {
    const items = [1, 2, 3].map((n) => ({ product_id: 'p1', name: `Item ${n}`, quantity: 1, unitPrice: 3.33 }));
    const { payload } = nf.buildNfce({ ...mesa, items, serviceFee: 1, discount: 0.1, payments: [{ method: 'CREDITO', amount: 10.89 }] }, config());
    expect(totalOf(payload)).toBe(10.89);
    expect(payload.pagamentos[0].tipoPagamento).toBe('03');
  });

  it('entrega exige CPF, ou sai como balcão se o contador permitir', () => {
    expect(nf.buildNfce(entrega, config()).errors).toEqual(['Entrega precisa do CPF do cliente']);
    const home = nf.buildNfce(entrega, config(), CPF).payload;
    expect(home).toMatchObject({ presencaComprador: 4, transporte: { modalidadeFrete: 0 }, dest: { cpf: '11144477735', nome: 'Ana', endereco: { numero: 'SN', codigoMunicipio: 2105708, uf: 'MA' } } });
    expect(home.pagamentos[0].tipoPagamento).toBe('17');
    expect(totalOf(home)).toBe(80);
    const counter = nf.buildNfce(entrega, config({ deliveryWithoutCpf: 'PRESENCIAL' })).payload;
    expect(counter.presencaComprador).toBe(1);
    expect(counter).not.toHaveProperty('dest');
    expect(totalOf(counter)).toBe(80);
  });

  it('recusa o que sairia errado', () => {
    const errors = (sale: any, cfg = config(), cpf?: string) => nf.buildNfce(sale, cfg, cpf).errors?.join(' | ') ?? '';
    expect(errors({ ...mesa, payments: [{ method: 'PIX', amount: 70 }] })).toContain('diferente da soma');
    expect(errors({ ...mesa, payments: [{ method: 'CARTAO_ENTREGA', amount: 75 }] })).toContain('débito ou crédito');
    expect(errors(mesa, config({ productCategoryMap: { p1: 'pizza' } }))).toBe('Sem categoria tributária: Coca');
    expect(errors({ ...mesa, items: [{ product_id: 'p3', name: 'X', quantity: 1, unitPrice: 75 }] })).toContain('Códigos de imposto incompletos');
    expect(errors(mesa, config(), '11111111111')).toBe('CPF inválido');
    expect(errors({ ...mesa, items: [] })).toContain('Venda sem itens');
  });

  it('só fica valendo com a conferência do contador', () => {
    expect(nf.readConfig({ mode: 'PRODUCTION' }).mode).toBe('TEST');
    expect(nf.readConfig({ mode: 'PRODUCTION', taxReviewed: true }).mode).toBe('PRODUCTION');
    expect(nf.readConfig(null)).toMatchObject({ mode: 'TEST', deliveryWithoutCpf: 'BLOCK', categories: [] });
  });

  it('lê a resposta da Notaas', () => {
    expect(nf.noteChanges({ status: 'issued', tpAmb: 2, numero: 42, serie: 1, chaveAcesso: 'abc', dataRecebimento: '2026-12-22T12:00:00Z' })).toEqual({ status: 'issued', environment: 2, number: 42, series: 1, access_key: 'abc', issued_at: '2026-12-22T12:00:00Z', error: null });
    expect(nf.noteChanges({ status: 'error', motivo: 'Rejeição: NCM' })).toEqual({ status: 'error', error: 'Rejeição: NCM' });
    expect(nf.noteChanges({ status: 'novidade' })).toEqual({});
  });
});

const note = (extra: Partial<FiscalNote>): FiscalNote => ({ id: 'n1', sale_key: 'SALAO:1', status: 'issued', environment: 1, total: 10, number: 5, series: 1, access_key: null, error: null, issued_at: null, cancel_requested_at: null, cancelled_at: null, created_at: '2026-12-22T10:00:00Z', ...extra });

describe('Emissão na tela', () => {
  it('nota valendo impede outra; teste, recusada e cancelada não', () => {
    expect(canIssue(undefined)).toBe(true);
    expect(canIssue(note({}))).toBe(false);
    expect(canIssue(note({ environment: null }))).toBe(false);
    expect(canIssue(note({ status: 'queued' }))).toBe(false);
    expect(canIssue(note({ environment: 2 }))).toBe(true);
    expect(canIssue(note({ status: 'error' }))).toBe(true);
    expect(canIssue(note({ status: 'cancelled' }))).toBe(true);
    expect(noteLabel(note({ environment: 2 }))).toBe('Nota 5 (teste)');
  });

  it('a nota de verdade aparece mesmo com tentativa mais nova', () => {
    const later = note({ id: 'n2', status: 'error', created_at: '2026-12-22T11:00:00Z' });
    expect(currentNotes([later, note({})]).get('SALAO:1')!.id).toBe('n1');
    expect(currentNotes([later, note({ environment: 2 })]).get('SALAO:1')!.id).toBe('n2');
  });

  const sales = ['b', 'a', 'c'].map((k) => ({ key: k, code: k, total: 1, at: `2026-12-22T1${k.charCodeAt(0) - 97}:00:00Z` }));
  it('lote segue a ordem das vendas, continua depois de recusa e espera o limite', async () => {
    const calls: string[] = [];
    const pause = vi.fn(async () => undefined);
    let limited = false;
    const issue = async (s: { key: string }) => {
      calls.push(s.key);
      if (s.key === 'b') throw new Error('Entrega precisa do CPF');
      if (s.key === 'c' && !limited) { limited = true; throw new FiscalError('limite', 30); }
      return note({ status: s.key === 'a' ? 'issued' : 'queued' });
    };
    const result = await issueBatch(sales, { onNote: () => undefined, onProgress: () => undefined, shouldStop: () => false, issue: issue as never, pause });
    expect(calls).toEqual(['a', 'b', 'c', 'c']);
    expect(pause).toHaveBeenCalledWith(30_000);
    expect(result).toEqual({ issued: 1, pending: 1, failed: [{ code: 'b', error: 'Entrega precisa do CPF' }], stopped: false });
  });

  it('parar interrompe antes da próxima venda', async () => {
    let done = 0;
    const result = await issueBatch(sales, { onNote: () => undefined, onProgress: (n) => { done = n; }, shouldStop: () => done >= 1, issue: async () => note({}) });
    expect(result).toMatchObject({ issued: 1, stopped: true });
  });

  it('situação da chave', () => {
    expect(issuerText({ configured: false }).ok).toBe(false);
    expect(issuerText({ configured: true, valid: false }).ok).toBe(false);
    expect(issuerText({ configured: true, valid: true }).ok).toBe(true);
  });

  it('a tela não diz mais que existe certificado cadastrado nem pede a senha', () => {
    const src = readFileSync(resolve(__dirname, '../../features/settings/FiscalNoteSettingsView.tsx'), 'utf8');
    expect(src).not.toContain('cadastrado com sucesso');
    expect(src).not.toContain('type="file"');
  });
});
