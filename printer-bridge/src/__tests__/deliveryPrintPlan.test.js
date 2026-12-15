import { describe, expect, it } from 'vitest';
import { deliveryPrintPlan, jobsToRows } from '../worker.js';

const row = (sector, product_name) => ({ sector, product_name, quantity: 1, unit_price: 10, doneness: null, notes: null });
const job = (sector, extra = {}) => ({ kind: 'ORDER', origin: 'DELIVERY', sector, items: [{ name: 'do setor' }], ...extra });

describe('cupom único do delivery', () => {
  const rows = [row('GRILL', 'Picanha'), row('BAR', 'Refrigerante')];

  it('churrasqueira imprime o pedido inteiro, com a bebida', () => {
    const plan = deliveryPrintPlan(job('GRILL'), rows);
    expect(plan.skip).toBe(false);
    expect(plan.items.map((i) => i.name)).toEqual(['Picanha', 'Refrigerante']);
  });
  it('bebida não sai separada', () => {
    expect(deliveryPrintPlan(job('BAR'), rows).skip).toBe(true);
  });
  it('cozinha de pedido com espeto continua recebendo só o dela', () => {
    const plan = deliveryPrintPlan(job('KITCHEN'), [...rows, row('KITCHEN', 'Porção')]);
    expect(plan.skip).toBe(false);
    expect(plan.items).toEqual([{ name: 'do setor' }]);
  });
  it('pedido sem espeto sai inteiro na cozinha', () => {
    const list = [row('KITCHEN', 'Porção'), row('BAR', 'Refrigerante')];
    expect(deliveryPrintPlan(job('KITCHEN'), list).items).toHaveLength(2);
    expect(deliveryPrintPlan(job('BAR'), list).skip).toBe(true);
  });
  it('pedido só de bebida ainda imprime', () => {
    expect(deliveryPrintPlan(job('BAR'), [row('BAR', 'Refrigerante')]).skip).toBe(false);
  });
  it('sem conseguir ler os itens, ou em 2ª via, imprime como veio', () => {
    expect(deliveryPrintPlan(job('BAR'), null).skip).toBe(false);
    expect(deliveryPrintPlan(job('BAR', { is_reprint: true }), rows).skip).toBe(false);
  });
  it('sem acesso aos itens, monta o pedido pelos cupons da fila (suco da cozinha entra na churrasqueira)', () => {
    const jobs = [
      { sector: 'GRILL', items: [{ name: 'Alcatra com acompanhamento', quantity: 1 }] },
      { sector: 'KITCHEN', items: [{ name: 'Sucos', quantity: 2 }] },
      { sector: 'BAR', items: [{ name: 'Cerveja', quantity: 1 }] },
    ];
    const list = jobsToRows(jobs);
    expect(deliveryPrintPlan(job('GRILL'), list).items.map((i) => i.name)).toEqual(['Alcatra com acompanhamento', 'Sucos', 'Cerveja']);
    expect(deliveryPrintPlan(job('BAR'), list).skip).toBe(true);
  });
  it('espeto com acompanhamento (churrasqueira + cozinha) sai uma vez só no cupom único', () => {
    const combo = { name: 'Picanha com acompanhamento', quantity: 1, doneness: 'AO_PONTO', notes: 'Baião de Dois' };
    // Pedido 335 de 15/12; a fila pode devolver a cozinha primeiro
    const jobs = [
      { sector: 'KITCHEN', items: [combo, { name: 'Purê', quantity: 1 }] },
      { sector: 'GRILL', items: [combo] },
    ];
    const names = (sector) => deliveryPrintPlan({ ...job(sector), items: jobs.find((j) => j.sector === sector).items }, jobsToRows(jobs)).items.map((i) => i.name);
    expect(names('GRILL')).toEqual(['Picanha com acompanhamento', 'Purê']);
    expect(names('KITCHEN')).toEqual(['Picanha com acompanhamento', 'Purê']);
  });
  it('dois espetos iguais em linhas separadas continuam sendo dois', () => {
    const items = [
      { name: 'Alcatra com acompanhamento', quantity: 1, notes: 'Baião de Dois' },
      { name: 'Alcatra com acompanhamento', quantity: 1, notes: 'Arroz de Cuxá' },
    ];
    const list = jobsToRows([{ sector: 'GRILL', items }, { sector: 'KITCHEN', items }]);
    expect(list.map((i) => i.notes)).toEqual(['Baião de Dois', 'Arroz de Cuxá']);
  });
  it('salão não muda', () => {
    expect(deliveryPrintPlan(job('BAR', { origin: 'SALON' }), rows).skip).toBe(false);
  });
});
