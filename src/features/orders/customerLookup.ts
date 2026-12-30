/** Clientes guardados, na tela Lançar pedido (Sanduba, supabase/pontox/050_clientes_do_lancamento.sql). */
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { phoneDigits, type StaffOrderForm } from './staffOrder';

export interface FoundCustomer {
  phone: string;
  name: string | null;
  street: string | null;
  number: string | null;
  neighborhood: string | null;
  complement: string | null;
  reference: string | null;
}
export type CustomerFields = Pick<StaffOrderForm, 'phone' | 'name' | 'street' | 'number' | 'neighborhood' | 'complement' | 'reference'>;

/** O que dá para procurar: 3 letras do nome ou 4 números do telefone. Menos que isso traria gente demais. */
export function searchTerm(value: string): string | null {
  const text = value.trim();
  if (/\p{L}/u.test(text)) return text.replace(/[^\p{L}\d]/gu, '').length >= 3 ? text : null;
  return phoneDigits(text).length >= 4 ? phoneDigits(text) : null;
}

/** Cliente escolhido na lista → campos da tela. O telefone vem do cadastro, sem máscara. */
export const fieldsOf = (c: FoundCustomer): CustomerFields => ({
  phone: c.phone, name: c.name ?? '', street: c.street ?? '', number: c.number ?? '', neighborhood: c.neighborhood ?? '', complement: c.complement ?? '', reference: c.reference ?? '',
});

/** Já é exatamente o que está na tela: não precisa aparecer como sugestão. */
export function isFilled(c: FoundCustomer, form: CustomerFields): boolean {
  return phoneDigits(form.phone) === c.phone && !!form.name.trim()
    && (!c.street || (form.street.trim() === c.street.trim() && form.number.trim() === (c.number ?? '').trim()));
}

/** "Rua Um, 10 · Centro"; null = cliente sem endereço guardado. */
export const addressLine = (c: FoundCustomer) => (c.street ? [[c.street, c.number].filter(Boolean).join(', '), c.neighborhood].filter(Boolean).join(' · ') : null);

/** Só na demonstração: gente inventada. */
const DEMO: FoundCustomer[] = [
  { phone: '99900000001', name: 'Maria Exemplo', street: 'Rua das Flores', number: '10', neighborhood: 'Centro', complement: 'Casa azul', reference: null },
  { phone: '99900000001', name: 'Maria Exemplo', street: 'Avenida do Trabalho', number: '250', neighborhood: 'Centro', complement: null, reference: 'Loja de tecidos' },
  { phone: '99900000002', name: 'Mário Exemplo', street: null, number: null, neighborhood: null, complement: null, reference: null },
];

/** Falhou ou a função ainda não está no banco: sem sugestão, a atendente digita como antes. */
export async function searchCustomers(term: string): Promise<FoundCustomer[]> {
  if (!isSupabaseConfigured) return DEMO.filter((c) => c.phone.includes(term) || c.name!.toLowerCase().includes(term.toLowerCase()));
  try {
    const { data, error } = await supabase.rpc('find_customers', { p_term: term });
    return error ? [] : (data as FoundCustomer[]) ?? [];
  } catch { return []; }
}

const PERSON = ['name', 'street', 'number', 'neighborhood', 'complement', 'reference'] as const;
/** O que o telefone preencheu sozinho (o que a atendente digitou não entra). */
export const filledBy = (before: StaffOrderForm, after: StaffOrderForm): Partial<StaffOrderForm> =>
  Object.fromEntries(PERSON.filter((k) => after[k] !== before[k]).map((k) => [k, after[k]]));
/** O telefone mudou: o que veio do número anterior é de outra pessoa e sai; o que foi digitado ou corrigido fica. */
export const withoutFilled = (form: StaffOrderForm, filled: Partial<StaffOrderForm>): StaffOrderForm =>
  ({ ...form, ...Object.fromEntries(PERSON.filter((k) => filled[k] && form[k] === filled[k]).map((k) => [k, ''])) });
