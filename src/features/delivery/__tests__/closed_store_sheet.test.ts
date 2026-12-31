import { describe, expect, it } from 'vitest';
import { closedLabel } from '../PublicMenuApp';

describe('janela do item com a loja fechada', () => {
  it('diz quando abre', () => {
    expect(closedLabel('abre amanhã às 18h')).toBe('Fechado · abre amanhã às 18h');
  });
  it('dentro do horário com o turno fechado, ou encerrado na mão, não promete horário', () => {
    expect(closedLabel('atendimento hoje até 23h30')).toBe('Loja fechada no momento');
    expect(closedLabel('pedidos delivery encerrados hoje')).toBe('Loja fechada no momento');
  });
});
