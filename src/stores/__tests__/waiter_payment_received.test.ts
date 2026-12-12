import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({
  isSupabaseConfigured: false,
  supabase: {},
}));

import { useTableStore } from '../useTableStore';
import { useAuthStore } from '../useAuthStore';
import { INITIAL_PROFILES, INITIAL_TABLES } from '../../lib/mockData';
import { billRequestSummary, closedTabHistory, firstName, isTabInClosing, orderAuthorLabel, receiptSummary, staffNameOf } from '../../lib/staffNames';
import { summarizeWaiterReceipts } from '../../lib/financeData';
import { auditEventFromLog } from '../../lib/auditData';
import { parseMoneyInput } from '../../features/waiter/WaiterReceivePaymentSheet';
import type { Tab } from '../../types/domain';

const master = INITIAL_PROFILES.find((p) => p.role === 'MASTER')!;
const waiter = INITIAL_PROFILES.find((p) => p.role === 'GARCOM')!;
const cashier = INITIAL_PROFILES.find((p) => p.role === 'CAIXA')!;

function makeTab(overrides: Partial<Tab> = {}): Tab {
  const now = new Date().toISOString();
  return {
    id: 'tab-1', shift_id: 'shift-1', table_id: INITIAL_TABLES[0]!.id, customer_name: null, people_count: 2,
    status: 'OPEN', opened_by: master.id, closed_by: null, subtotal: 100, service_fee: 10, service_fee_enabled: true,
    discount: 0, total: 110, notes: null, opened_at: now, closed_at: null, updated_at: now, updated_by: master.id, version: 3,
    ...overrides,
  };
}

describe('Garçom em cada pedido', () => {
  const names = { [waiter.id]: 'Lucas Garçom', [master.id]: 'Carlos' };

  it('mostra quem lançou, não quem abriu a mesa', () => {
    expect(orderAuthorLabel({ created_by: waiter.id, source: null }, names)).toBe('Lucas Garçom');
    expect(orderAuthorLabel({ created_by: master.id }, names)).toBe('Carlos');
  });

  it('pedido do cardápio digital aparece como do cliente', () => {
    expect(orderAuthorLabel({ created_by: master.id, source: 'QR' }, names)).toBe('Cliente (cardápio)');
  });

  it('o próprio usuário aparece mesmo antes de carregar a lista de nomes', () => {
    expect(staffNameOf('novo', {}, { id: 'novo', name: 'Bruno' })).toBe('Bruno');
    expect(staffNameOf('desconhecido', {}, { id: 'novo', name: 'Bruno' })).toBeNull();
    expect(orderAuthorLabel(undefined, names)).toBeNull();
  });

  it('primeiro nome cabe no cartão da mesa', () => {
    expect(firstName('Suzana Viera')).toBe('Suzana');
    expect(firstName(null)).toBe('');
  });
});

describe('Recebi o pagamento (mesa em fechamento)', () => {
  beforeEach(() => {
    useTableStore.setState({ tables: INITIAL_TABLES, tabs: [makeTab()], orders: [], orderItems: [], payments: [] });
    useAuthStore.setState({ currentProfile: waiter });
  });

  it('garçom marca o recebimento: mesa NÃO encerra e fica em fechamento com o nome dele', async () => {
    const ok = await useTableStore.getState().markTabPaymentReceived('tab-1', 'DINHEIRO', null, waiter.id, '  troco de 50  ');
    expect(ok).toBe(true);
    const tab = useTableStore.getState().tabs[0]!;
    expect(tab.status).toBe('OPEN');
    expect(tab.closed_at).toBeNull();
    expect(tab.payment_received_by).toBe(waiter.id);
    expect(tab.payment_received_method).toBe('DINHEIRO');
    expect(tab.payment_received_amount).toBe(110); // sem valor = conta inteira
    expect(tab.payment_received_notes).toBe('troco de 50');
    expect(isTabInClosing(tab)).toBe(true);
    // Vai para a fila do caixa, sem pagamento lançado (quem lança e encerra é o caixa)
    expect(useTableStore.getState().tables.find((t) => t.id === tab.table_id)!.status).toBe('AGUARDANDO_CONTA');
    expect(useTableStore.getState().payments).toHaveLength(0);
  });

  it('valor diferente do total é guardado como informado', async () => {
    await useTableStore.getState().markTabPaymentReceived('tab-1', 'PIX', 55.555, waiter.id);
    expect(useTableStore.getState().tabs[0]!.payment_received_amount).toBe(55.56);
  });

  it('recusa comanda encerrada e valor zerado', async () => {
    await expect(useTableStore.getState().markTabPaymentReceived('tab-1', 'PIX', 0, waiter.id)).rejects.toThrow(/maior que zero/);
    useTableStore.setState({ tabs: [makeTab({ status: 'CLOSED' })] });
    await expect(useTableStore.getState().markTabPaymentReceived('tab-1', 'PIX', null, waiter.id)).rejects.toThrow(/encerrada/);
  });

  it('só quem marcou, o caixa ou a gerência desfaz', async () => {
    useTableStore.setState({ tabs: [makeTab({ payment_received_by: 'outro-garcom', payment_received_method: 'PIX', payment_received_amount: 110 })] });
    await expect(useTableStore.getState().undoTabPaymentReceived('tab-1', waiter.id)).rejects.toThrow(/Só quem marcou/);
    useAuthStore.setState({ currentProfile: cashier });
    expect(await useTableStore.getState().undoTabPaymentReceived('tab-1', cashier.id)).toBe(true);
    expect(isTabInClosing(useTableStore.getState().tabs[0])).toBe(false);
  });

  it('resumo para o caixa: quem recebeu, quanto e como', () => {
    const text = receiptSummary({ payment_received_by: waiter.id, payment_received_method: 'CREDITO', payment_received_amount: 120.5, payment_received_at: null }, { [waiter.id]: 'Lucas' });
    expect(text).toMatch(/^Lucas recebeu R\$\s?120,50 em Crédito$/);
    expect(isTabInClosing(makeTab({ status: 'CLOSED', payment_received_by: waiter.id }))).toBe(false);
  });

  it('lê o valor digitado no celular', () => {
    expect(parseMoneyInput('120,50')).toBe(120.5);
    expect(parseMoneyInput('1.234,5')).toBe(1234.5);
    expect(parseMoneyInput('R$ 80')).toBe(80);
    expect(parseMoneyInput('')).toBeNull();
    expect(parseMoneyInput('abc')).toBeNull();
    expect(parseMoneyInput('0')).toBeNull();
  });
});

describe('Relatório e auditoria de quem recebeu', () => {
  it('soma por garçom e separa por forma de pagamento', () => {
    const rows = summarizeWaiterReceipts([
      { at: '2026-12-12T22:00:00Z', waiter_id: 'a', method: 'DINHEIRO', amount: 100, closed: true },
      { at: '2026-12-12T22:10:00Z', waiter_id: 'a', method: 'PIX', amount: 50.1, closed: false },
      { at: '2026-12-12T22:20:00Z', waiter_id: 'b', method: 'CREDITO', amount: 300, closed: true },
    ], { a: 'Antonio', b: 'Bruno' });
    expect(rows.map(([n]) => n)).toEqual(['Bruno', 'Antonio']);
    const antonio = rows[1]![1];
    expect(antonio).toEqual({ tables: 2, total: 150.1, byMethod: { DINHEIRO: 100, PIX: 50.1 }, open: 1 });
  });

  const row = (action: string, data: Record<string, unknown>, extra: Partial<{ entity_id: string; user_id: string }> = {}) => ({
    id: 'l1', created_at: '2026-12-12T22:00:00Z', user_id: 'u1', action, entity_type: 'tabs', old_data: null, new_data: data, ...extra,
  });
  const names = new Map([['u1', 'Ana Caixa']]);

  it('auditoria mostra mesa, valor, forma e o garçom que recebeu', () => {
    const e = auditEventFromLog(row('MESA_ENCERRADA_RECEBIDA_GARCOM', { table_number: 12, amount: 120, method: 'DINHEIRO', waiter_name: 'Lucas' }), names)!;
    expect(e.kind).toBe('RECEBIMENTO_GARCOM');
    expect(e.title).toBe('Caixa encerrou mesa recebida pelo garçom');
    expect(e.userName).toBe('Ana Caixa');
    expect(e.detail).toMatch(/^Mesa 12 · R\$\s?120,00 em Dinheiro · recebido por Lucas$/);
    expect(auditEventFromLog(row('GARCOM_RECEBEU_PAGAMENTO', { table_number: 901, amount: 30, method: 'PIX', waiter_name: 'Bruno' }), names)!.detail).toMatch(/^Consumo local/);
  });

  it('item cancelado diz quem tinha lançado o pedido', () => {
    const e = auditEventFromLog(row('CANCELAR_ITEM', { product_name: 'Picanha', reason: 'Lançado errado' }, { entity_id: 'item-9' }), names, new Map([['item-9', 'Bruno']]))!;
    expect(e.detail).toBe('Picanha · lançado por Bruno');
    expect(e.reason).toBe('Lançado errado');
  });
});

describe('Migração 00077', () => {
  const sql = readFileSync(resolve(__dirname, '../../../supabase/migrations/00077_waiter_payment_received.sql'), 'utf8');
  const markFn = sql.slice(sql.indexOf('CREATE OR REPLACE FUNCTION mark_tab_payment_received'), sql.indexOf('CREATE OR REPLACE FUNCTION undo_tab_payment_received'));

  it('garçom pode marcar, mas a função não encerra a mesa nem lança pagamento', () => {
    expect(markFn).toMatch(/'GARCOM'/);
    expect(markFn).not.toMatch(/'CLOSED'/);
    expect(markFn).not.toMatch(/INSERT INTO payments/);
    expect(markFn).toMatch(/INSERT INTO audit_logs/);
  });

  it('está anexada ao setup_complete.sql', () => {
    const setup = readFileSync(resolve(__dirname, '../../../supabase/setup_complete.sql'), 'utf8');
    expect(setup).toContain('mark_tab_payment_received');
    expect(setup).toContain('trg_tabs_payment_received');
  });
});

describe('Quem pediu a conta e quem recebeu (00078)', () => {
  beforeEach(() => {
    useTableStore.setState({ tables: INITIAL_TABLES, tabs: [makeTab()], orders: [], orderItems: [], payments: [] });
    useAuthStore.setState({ currentProfile: waiter });
  });

  it('pedir a conta grava quem pediu na comanda aberta', () => {
    useTableStore.getState().requestBill(INITIAL_TABLES[0]!.id);
    const tab = useTableStore.getState().tabs[0]!;
    expect(tab.bill_requested_by).toBe(waiter.id);
    expect(tab.bill_requested_at).toBeTruthy();
    expect(tab.status).toBe('OPEN');
    expect(billRequestSummary(tab, { [waiter.id]: 'Lucas' })).toMatch(/^Lucas pediu a conta às \d{2}:\d{2}$/);
    expect(billRequestSummary(makeTab(), {})).toBeNull();
  });

  it('comanda encerrada conta a história: pediu a conta, recebeu e encerrou', () => {
    const names = { [waiter.id]: 'Lucas', [cashier.id]: 'Ana', 'bruno': 'Bruno' };
    expect(closedTabHistory({ bill_requested_by: 'bruno', payment_received_by: waiter.id, closed_by: cashier.id }, [cashier.id], names))
      .toEqual(['Conta pedida por Bruno', 'Recebido por Lucas (garçom)', 'Encerrada por Ana']);
    // Sem garçom: quem recebeu é quem lançou os pagamentos no caixa
    expect(closedTabHistory({ bill_requested_by: null, payment_received_by: null, closed_by: cashier.id }, [cashier.id, cashier.id], names))
      .toEqual(['Recebido por Ana', 'Encerrada por Ana']);
  });

  it('auditoria mostra quem pediu a conta', () => {
    const e = auditEventFromLog({ id: 'l2', created_at: '2026-12-12T22:00:00Z', user_id: 'u1', action: 'PEDIU_CONTA', entity_type: 'tabs', old_data: null, new_data: { table_number: 7, total: 80, waiter_name: 'Lucas' } }, new Map([['u1', 'Lucas']]))!;
    expect(e.kind).toBe('CONTA_PEDIDA');
    expect(e.detail).toMatch(/^Mesa 7 · conta de R\$\s?80,00 · pedida por Lucas$/);
  });

  it('migração 00078 grava quem pediu e está no setup_complete.sql', () => {
    const sql = readFileSync(resolve(__dirname, '../../../supabase/migrations/00078_bill_requested_by.sql'), 'utf8');
    expect(sql).toMatch(/bill_requested_by = v_uid/);
    expect(sql).toMatch(/'PEDIU_CONTA'/);
    expect(sql).toMatch(/enqueue_bill_print/);
    const setup = readFileSync(resolve(__dirname, '../../../supabase/setup_complete.sql'), 'utf8');
    expect(setup).toContain('00078_bill_requested_by.sql');
  });
});