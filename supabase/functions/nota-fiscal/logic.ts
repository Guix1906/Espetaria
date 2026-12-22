// Regras puras da nota-fiscal (sem rede nem banco). Testadas em src/lib/__tests__/nota_fiscal.test.ts

export interface TaxCategory { id: string; name: string; ncm: string; cfop: string; csosn: string; origin: string }
export interface FiscalConfig {
  /** TEST = Notaas em homologação (sem valor fiscal); PRODUCTION = valendo. */
  mode: 'TEST' | 'PRODUCTION';
  taxReviewed: boolean;
  /** Vazio = série cadastrada na Notaas. */
  series: string;
  /** Entrega sem CPF: BLOCK não emite; PRESENCIAL emite como venda no balcão (decisão do contador). */
  deliveryWithoutCpf: 'BLOCK' | 'PRESENCIAL';
  categories: TaxCategory[];
  productCategoryMap: Record<string, string>;
}
export interface SaleItem { product_id: string | null; name: string; quantity: number; unitPrice: number }
export interface SalePayment { method: string; amount: number; online?: boolean }
export interface Sale {
  code: string;
  isDelivery: boolean;
  items: SaleItem[];
  payments: SalePayment[];
  serviceFee: number;
  deliveryFee: number;
  discount: number;
  customer?: { name?: string | null; street?: string | null; number?: string | null; neighborhood?: string | null };
}

const CITY = { codigoMunicipio: 2105708, cidade: 'Lago da Pedra', uf: 'MA', cep: '65715000' };
const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export function readConfig(raw: unknown): FiscalConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<FiscalConfig>;
  return {
    mode: c.mode === 'PRODUCTION' && c.taxReviewed === true ? 'PRODUCTION' : 'TEST',
    taxReviewed: c.taxReviewed === true,
    series: digits(c.series),
    deliveryWithoutCpf: c.deliveryWithoutCpf === 'PRESENCIAL' ? 'PRESENCIAL' : 'BLOCK',
    categories: Array.isArray(c.categories) ? c.categories : [],
    productCategoryMap: c.productCategoryMap && typeof c.productCategoryMap === 'object' ? c.productCategoryMap : {},
  };
}

export function isValidCpf(value: unknown): boolean {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

/** Reparte centavos pelos itens na proporção do valor; a soma sempre fecha. */
export function splitCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  let left = total - parts.reduce((s, p) => s + p, 0);
  for (let i = 0; left > 0; i = (i + 1) % parts.length) if (weights[i]! > 0) { parts[i]!++; left--; }
  return parts;
}

function paymentCode(p: SalePayment): Record<string, unknown> | null {
  const valor = cents(p.amount) / 100;
  switch (p.method) {
    case 'DINHEIRO': return { tipoPagamento: '01', valor };
    case 'CREDITO': return { tipoPagamento: '03', valor };
    case 'DEBITO': return { tipoPagamento: '04', valor };
    // 17 = PIX com QR do pedido (confirmado pelo banco); 20 = chave PIX da loja
    case 'PIX': return { tipoPagamento: p.online ? '17' : '20', valor };
    case 'OUTROS': return { tipoPagamento: '99', valor, descricaoPagamento: 'Outros' };
    default: return null;
  }
}

/** Monta a NFC-e no formato da Notaas ou diz, em português, o que falta. */
export function buildNfce(sale: Sale, config: FiscalConfig, cpfInput?: string | null): { payload: Record<string, unknown>; total: number } | { errors: string[] } {
  const errors: string[] = [];
  const cpf = digits(cpfInput);
  if (cpf && !isValidCpf(cpf)) errors.push('CPF inválido');

  // Itens iguais viram uma linha; brinde (R$ 0) não entra na nota
  const lines = new Map<string, SaleItem>();
  for (const i of sale.items) {
    if (cents(i.unitPrice) <= 0 || i.quantity <= 0) continue;
    const key = `${i.product_id}|${i.name}|${cents(i.unitPrice)}`;
    const line = lines.get(key);
    if (line) line.quantity += i.quantity; else lines.set(key, { ...i });
  }
  const items = [...lines.values()];
  if (!items.length) errors.push('Venda sem itens');

  const categoryOf = (i: SaleItem) => config.categories.find((c) => c.id === (i.product_id ? config.productCategoryMap[i.product_id] : undefined));
  const untaxed = [...new Set(items.filter((i) => !categoryOf(i)).map((i) => i.name))];
  if (untaxed.length) errors.push(`Sem categoria tributária: ${untaxed.join(', ')}`);
  for (const c of new Set(items.map(categoryOf))) {
    if (c && (digits(c.ncm).length !== 8 || digits(c.cfop).length !== 4 || !['102', '103', '300', '400', '500'].includes(digits(c.csosn)))) errors.push(`Códigos de imposto incompletos em "${c.name}"`);
  }

  const payments = sale.payments.filter((p) => cents(p.amount) > 0);
  const codes = payments.map(paymentCode);
  if (!payments.length) errors.push('Venda sem pagamento');
  if (codes.includes(null)) errors.push('Cartão sem informar se foi débito ou crédito');

  const totals = items.map((i) => cents(i.unitPrice) * i.quantity);
  const gross = totals.reduce((s, v) => s + v, 0);
  const discount = cents(sale.discount);
  const service = cents(sale.serviceFee);
  const delivery = cents(sale.deliveryFee);
  const total = gross - discount + service + delivery;
  if (discount >= gross && gross > 0) errors.push('Desconto maior que o valor dos itens');
  if (payments.length && total !== payments.reduce((s, p) => s + cents(p.amount), 0)) errors.push('Valor pago diferente da soma dos itens');

  // Entrega em domicílio só é aceita com o cliente identificado
  const c = sale.customer ?? {};
  const home = sale.isDelivery && !!cpf;
  if (sale.isDelivery && !cpf && config.deliveryWithoutCpf === 'BLOCK') errors.push('Entrega precisa do CPF do cliente');
  if (home && (!c.street?.trim() || !c.neighborhood?.trim())) errors.push('Entrega sem rua ou bairro');
  if (errors.length) return { errors };

  const discounts = splitCents(discount, totals);
  const extras = splitCents(service + (home ? 0 : delivery), totals);
  const freight = splitCents(home ? delivery : 0, totals);
  const name = c.name?.trim().slice(0, 60);
  const dest = cpf ? {
    cpf,
    ...(name && name.length > 1 ? { nome: name } : {}),
    ...(home ? { endereco: { logradouro: c.street!.trim().slice(0, 60), numero: c.number?.trim().slice(0, 60) || 'SN', bairro: c.neighborhood!.trim().slice(0, 60), ...CITY } } : {}),
  } : null;

  return {
    total: total / 100,
    payload: {
      modelo: 65,
      ...(config.series ? { serie: Number(config.series) } : {}),
      naturezaOperacao: 'Venda a consumidor',
      presencaComprador: home ? 4 : 1,
      ...(home ? { indicadorIntermediador: 0, transporte: { modalidadeFrete: 0 } } : {}),
      ...(dest ? { dest } : {}),
      items: items.map((i, n) => {
        const tax = categoryOf(i)!;
        return {
          codigo: (i.product_id ?? 'ITEM').replace(/-/g, '').slice(0, 12),
          descricao: i.name.trim().slice(0, 120),
          ncm: digits(tax.ncm), cfop: digits(tax.cfop), csosn: digits(tax.csosn), origem: Number(digits(tax.origin)) || 0,
          unidade: 'UN', quantidade: i.quantity, valorUnitario: cents(i.unitPrice) / 100, valorTotal: totals[n]! / 100,
          ...(discounts[n] ? { desconto: discounts[n]! / 100 } : {}),
          ...(extras[n] ? { outrasDespesas: extras[n]! / 100 } : {}),
          ...(freight[n] ? { valorFrete: freight[n]! / 100 } : {}),
        };
      }),
      pagamentos: codes,
      infCpl: `Venda ${sale.code}`,
    },
  };
}

const STATUSES = ['queued', 'processing', 'issued', 'error', 'cancelled'];

/** Traduz a resposta de status da Notaas para as colunas de fiscal_notes. */
export function noteChanges(body: Record<string, any>): Record<string, unknown> {
  const status = STATUSES.includes(body.status) ? body.status : undefined;
  const env = Number(body.tpAmb);
  return {
    ...(status ? { status } : {}),
    ...(env === 1 || env === 2 ? { environment: env } : {}),
    ...(body.numero ?? body.nNf ? { number: Number(body.numero ?? body.nNf) } : {}),
    ...(body.serie !== undefined ? { series: Number(body.serie) } : {}),
    ...(body.chaveAcesso ? { access_key: String(body.chaveAcesso) } : {}),
    ...(status === 'issued' ? { issued_at: body.dataRecebimento ?? body.dhRecbto ?? body.updatedAt ?? null, error: body.errorMessage ? String(body.errorMessage).slice(0, 500) : null } : {}),
    ...(status === 'cancelled' ? { cancelled_at: body.cancelledAt ?? body.updatedAt ?? null, error: null } : {}),
    ...(status === 'error' ? { error: String(body.motivo ?? body.xMotivo ?? body.errorMessage ?? 'Nota recusada').slice(0, 500) } : {}),
  };
}
