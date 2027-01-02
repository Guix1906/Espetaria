import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('barra da Visão geral', () => {
  // 02/01: "usePrinterAlert() || useConnectionProblem()" derrubava a tela assim que a impressora ficava sem sinal
  it.each(['components/layout/OverviewBar.tsx', 'components/layout/PrinterStatusWidget.tsx', 'features/orders/OrdersBoard.tsx'])('%s: nenhum hook depois de "||", "&&" ou "?"', (file) => {
    const code = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
    expect(code.split('\n').filter((line) => /(\|\||&&|\?)\s*(Boolean\()?use[A-Z]\w*\(/.test(line))).toEqual([]);
  });
});
