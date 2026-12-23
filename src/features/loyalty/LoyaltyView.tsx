import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Gift, RefreshCw, Search, Settings, Users, Wallet, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterChip } from '../../components/ui/FilterChip';
import { KpiCard } from '../../components/ui/KpiCard';
import { StatusTag } from '../../components/ui/StatusTag';
import { BrandLoader } from '../../components/ui/BrandLoader';
import { fetchAll } from '../../lib/financeData';
import { formatBRL } from '../../lib/formatters';
import { callRpc } from '../../lib/remote';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useAuthStore } from '../../stores/useAuthStore';
import { useStockStore } from '../../stores/useStockStore';
import {
  DEFAULT_LOYALTY, WEEKDAY_NAMES, buildCards, daysSince, normalizeLoyalty,
  type LoyaltyCard, type LoyaltyConfig, type LoyaltyOrder, type LoyaltyReward, type LoyaltyStart, type LoyaltyUse,
} from './loyalty';
import { LoyaltyPerformance } from './LoyaltyPerformance';
import type { CashbackStart } from './cashback';
import { SectionTabs } from '../../components/ui/SectionTabs';

type Filter = 'ALL' | 'PRIZE' | 'CASHBACK' | 'AWAY';
export type Use = LoyaltyUse & { phone: string };
export type Start = LoyaltyStart & { phone: string };
const PAGE = 50;
export const INPUT = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink';
export const maskPhone = (p: string) => (p.length === 11 ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : p.length === 10 ? `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}` : p);
export const dateOf = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

/** `days`: até quando olhar para trás (o cartão usa 400 dias, igual ao cardápio). */
export async function loadLoyalty(days = 400) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  type OrderRow = { phone: string; customer_name: string; created_at: string; subtotal: number; status: string; order_type: string; paid_at: string | null; delivered_at: string | null; cashback_earned: number; cashback_used: number };
  type UseRow = { id: string; phone: string; kind: 'REWARD' | 'CASHBACK'; reward_at: number | null; cycle_no: number | null; amount: number; created_at: string; delivery_order_id: string | null };
  const [settings, orders, uses, cards, cash] = await Promise.all([
    supabase.from('restaurant_settings').select('loyalty').limit(1).maybeSingle(),
    fetchAll<OrderRow>((a, b) => supabase.from('delivery_orders').select('phone, customer_name, created_at, subtotal, status, order_type, paid_at, delivered_at, cashback_earned, cashback_used').gte('created_at', since).order('id').range(a, b) as never),
    fetchAll<UseRow>((a, b) => supabase.from('loyalty_redemptions').select('id, phone, kind, reward_at, cycle_no, amount, created_at, delivery_order_id').is('voided_at', null).order('id').range(a, b) as never),
    // Progresso do Anota (016); sem a tabela, segue sem ele
    fetchAll<Start>((a, b) => supabase.from('loyalty_start').select('phone, name, done, rewards').order('phone').range(a, b) as never).catch(() => [] as Start[]),
    fetchAll<CashbackStart>((a, b) => supabase.from('cashback_start').select('phone, name, earned, redeemed, balance, orders, redeemed_orders, imported_at').order('phone').range(a, b) as never)
      .then((list) => list.map((c) => ({ ...c, earned: Number(c.earned), redeemed: Number(c.redeemed), balance: Number(c.balance) }))),
  ]);
  if (settings.error) throw new Error(/loyalty/.test(settings.error.message) ? 'A fidelidade ainda não foi instalada no banco (002_fidelidade.sql).' : settings.error.message);
  // Todo mundo de cashback_start também está em loyalty_start (018)
  const cashOf = new Map(cash.map((c) => [c.phone, c]));
  const starts = cards.map<Start>((s) => { const c = cashOf.get(s.phone); return c && c.balance > 0 ? { ...s, cashback: c.balance, cashbackAt: c.imported_at } : s; });
  return {
    starts, cash,
    config: normalizeLoyalty(settings.data?.loyalty ?? DEFAULT_LOYALTY),
    orders: orders.map<LoyaltyOrder>((o) => ({ at: o.created_at, subtotal: Number(o.subtotal), status: o.status, type: o.order_type, paid: Boolean(o.paid_at), cashback: Number(o.cashback_earned), cashbackUsed: Number(o.cashback_used), doneAt: o.delivered_at, customerName: o.customer_name, phone: o.phone })),
    uses: uses.map<Use>((u) => ({ id: u.id, phone: u.phone, kind: u.kind, reward_at: u.reward_at, cycle_no: u.cycle_no, amount: Number(u.amount), at: u.created_at, orderId: u.delivery_order_id })),
  };
}

const goalsText = (list: LoyaltyReward[]) => list.map((r) => `${r.at}ª ${r.label.toLowerCase()}`).join(' · ') || 'sem prêmio';

/** Aba Fidelidade da tela Clientes (Sanduba do Del): cartão, prêmios e cashback. */
export function LoyaltyView() {
  const role = useAuthStore((s) => s.currentProfile.role);
  const canEdit = role === 'MASTER' || role === 'GERENTE';
  const [data, setData] = useState<{ config: LoyaltyConfig; orders: LoyaltyOrder[]; uses: Use[]; starts: Start[] } | null>(null);
  const [section, setSection] = useState<'cards' | 'performance'>('performance');
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<LoyaltyCard | null>(null);
  const [editing, setEditing] = useState(false);

  const reload = useCallback(async () => {
    if (!isSupabaseConfigured) { setData((await import('../customers/demoCustomers')).demoCustomers()); setLoading(false); return; }
    setLoading(true); setError(null);
    try { setData(await loadLoyalty()); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const cards = useMemo(() => (data ? buildCards(data.orders, data.uses, data.config, new Date(), data.starts) : []), [data]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qd = q.replace(/\D/g, '');
    return cards.filter((c) => {
      if (filter === 'PRIZE' && !c.available.length) return false;
      if (filter === 'CASHBACK' && c.cashbackBalance <= 0) return false;
      if (filter === 'AWAY' && (daysSince(c.lastOrderAt) ?? 0) < 30) return false;
      return !q || c.name.toLowerCase().includes(q) || (qd.length > 2 && c.phone.includes(qd));
    });
  }, [cards, filter, search]);

  if (loading && !data) return <BrandLoader label="Carregando a fidelidade..." />;
  const cfg = data?.config ?? DEFAULT_LOYALTY;
  const openCard = open ? cards.find((c) => c.phone === open.phone) ?? open : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5 text-sm text-ink-muted">
          <p>{cfg.cashback_enabled ? `Cashback ligado: ${toText(cfg.cashback_pct)}% por ${cfg.cashback_days} dias${cfg.cashback_online_only ? ', só em pedido pago online' : ''}.` : 'Cashback desligado.'}</p>
          {!cfg.enabled && <p>Cartão de compras desligado: o cliente não vê os pontos no cardápio.</p>}
          <p>Cliente novo, 1º cartão: {goalsText(cfg.rewards)}</p>
          <p>Cliente antigo e 2º cartão em diante: {goalsText(cfg.returning_rewards)}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => void reload()}><RefreshCw className="mr-1 inline h-4 w-4" />Atualizar</Button>
          {canEdit && <Button variant="secondary" onClick={() => setEditing(true)}><Settings className="mr-1 inline h-4 w-4" />Regras</Button>}
        </div>
      </div>
      {error && <p role="alert" className="rounded-md bg-danger-50 p-3 text-sm text-danger-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Com cartão" value={cards.length} icon={Users} />
        <KpiCard label="Com prêmio para usar" value={cards.filter((c) => c.available.length).length} icon={Gift} />
        <KpiCard label="Cashback em aberto" value={formatBRL(cards.reduce((s, c) => s + c.cashbackBalance, 0))} icon={Wallet} />
        <KpiCard label="Sumidos há 30 dias" value={cards.filter((c) => (daysSince(c.lastOrderAt) ?? 0) >= 30).length} icon={Users} />
      </div>

      <SectionTabs label="Seções da fidelidade" value={section} onChange={setSection}
        items={[{ id: 'performance', label: 'Desempenho', icon: Gift }, { id: 'cards', label: 'Prêmios e cashback', icon: Wallet }]} />

      {section === 'performance' ? <LoyaltyPerformance cards={cards} cfg={cfg} maskPhone={maskPhone} onOpen={setOpen} /> : <>
      <div className="flex flex-wrap items-center gap-2">
        <FilterChip active={filter === 'ALL'} onClick={() => setFilter('ALL')}>Todos</FilterChip>
        <FilterChip active={filter === 'PRIZE'} onClick={() => setFilter('PRIZE')}>Com prêmio</FilterChip>
        <FilterChip active={filter === 'CASHBACK'} onClick={() => setFilter('CASHBACK')}>Com cashback</FilterChip>
        <FilterChip active={filter === 'AWAY'} onClick={() => setFilter('AWAY')}>Sumidos</FilterChip>
        <label className="relative ml-auto w-full sm:w-72">
          <span className="sr-only">Buscar cliente</span>
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input className={`${INPUT} pl-9`} placeholder="Nome ou WhatsApp" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={Gift} title={cards.length ? 'Nenhum cliente neste filtro' : 'Nenhum cliente ainda'}
          description={cards.length ? 'Troque o filtro ou a busca.' : 'Os clientes aparecem aqui quando um pedido do delivery é entregue ou pago.'} />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-ink-muted">
              <tr className="border-b border-line">
                <th className="p-3 font-medium">Cliente</th><th className="p-3 font-medium">Cartão</th><th className="p-3 font-medium">Prêmio</th>
                <th className="p-3 text-right font-medium">Cashback</th><th className="p-3 font-medium">Última compra</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, limit).map((c) => {
                const away = daysSince(c.lastOrderAt) ?? 0;
                return (
                  <tr key={c.phone} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-muted" onClick={() => setOpen(c)}>
                    <td className="p-3"><span className="font-medium text-ink">{c.name || 'Sem nome'}</span><span className="block text-ink-muted">{maskPhone(c.phone)}</span></td>
                    <td className="p-3">
                      <span className="font-mono">{c.inCycle}/{cfg.cycle}</span>
                      <div className="mt-1 h-1.5 w-24 rounded bg-surface-muted"><div className="h-1.5 rounded bg-brand-600" style={{ width: `${(c.inCycle / cfg.cycle) * 100}%` }} /></div>
                    </td>
                    <td className="p-3">{c.available.length ? <StatusTag kind="ready">{c.available.length === 1 ? c.available[0]?.label : `${c.available.length} prêmios`}</StatusTag> : <span className="text-ink-muted">{c.next ? `faltam ${c.next.missing}` : '—'}</span>}</td>
                    <td className="p-3 text-right font-mono">{formatBRL(c.cashbackBalance)}</td>
                    <td className="p-3">{c.lastOrderAt ? dateOf(c.lastOrderAt) : '—'}{away >= 30 && <span className="block text-danger-700">há {away} dias</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > limit && <div className="flex justify-center"><Button variant="secondary" onClick={() => setLimit((v) => v + PAGE)}>Mostrar mais {Math.min(PAGE, shown.length - limit)}</Button></div>}
      </>}

      {openCard && <CustomerDialog card={openCard} cfg={cfg} uses={(data?.uses ?? []).filter((u) => u.phone === openCard.phone)} canVoid={canEdit} onClose={() => setOpen(null)} onChanged={reload} />}
      {editing && <RulesDialog cfg={cfg} onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); await reload(); }} />}
    </div>
  );
}

export function CustomerDialog({ card, cfg, uses, canVoid, onClose, onChanged }: { card: LoyaltyCard; cfg: LoyaltyConfig; uses: Use[]; canVoid: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const products = useStockStore((s) => s.products);
  const rewardProducts = products.filter((p) => cfg.reward_products.includes(p.id)).map((p) => p.name);

  const run = async (args: Record<string, unknown>) => {
    setBusy(true);
    const ok = await callRpc('register_loyalty_use', { p_phone: card.phone, p_reward_at: null, p_cycle_no: null, p_amount: null, p_order_ref: ref, p_notes: null, ...args }, 'fidelidade');
    setBusy(false);
    if (ok) { setAmount(''); await onChanged(); }
  };
  const voidUse = async (id: string) => {
    if (!window.confirm('Desfazer esse uso? O prêmio ou o cashback volta para o cliente.')) return;
    setBusy(true);
    await callRpc('void_loyalty_use', { p_id: id }, 'fidelidade');
    setBusy(false);
    await onChanged();
  };
  const value = Number(amount.replace(',', '.'));
  const canUseCash = value > 0 && value <= card.cashbackBalance + 0.001 && card.cashbackBalance >= cfg.cashback_min_use;

  return (
    <Dialog label={`Fidelidade de ${card.name || maskPhone(card.phone)}`} onClose={onClose}>
      <Panel title={card.name || 'Sem nome'} subtitle={`${maskPhone(card.phone)} · ${card.returning ? 'cliente antigo' : 'cliente novo'} · ${card.orders} pedidos aqui · ${formatBRL(card.spent)} em produtos`} onClose={onClose}
        footer={<Button variant="secondary" onClick={onClose}>Fechar</Button>}>
        <div>
          <p className="text-sm text-ink">Cartão {card.cycleNo > 1 ? `(${card.cycleNo}ª volta) ` : ''}<span className="font-mono">{card.inCycle}/{cfg.cycle}</span>{card.next && ` · faltam ${card.next.missing} para ${card.next.label.toLowerCase()}`}</p>
          <div className="mt-2 flex flex-wrap gap-1" aria-hidden="true">
            {Array.from({ length: cfg.cycle }, (_, i) => (
              <span key={i} className={`flex h-7 w-7 items-center justify-center rounded text-xs font-mono ${i < card.inCycle ? 'bg-brand-600 text-white' : 'bg-surface-muted text-ink-muted'} ${card.goals.some((r) => r.at === i + 1) ? 'ring-2 ring-brand-300' : ''}`}>{i + 1}</span>
            ))}
          </div>
        </div>

        <label className="block text-sm"><span className="text-ink-muted">Pedido (opcional)</span>
          <input className={INPUT} placeholder="Nº do pedido em que foi usado" value={ref} onChange={(e) => setRef(e.target.value)} /></label>

        <section>
          <h3 className="mb-2 font-medium text-ink">Prêmios para usar</h3>
          {card.available.length === 0 ? <p className="text-sm text-ink-muted">Nenhum no momento.</p> : card.available.map((r) => (
            <div key={`${r.cycleNo}-${r.at}`} className="mb-2 flex items-center justify-between gap-3 rounded-md bg-surface-muted p-3">
              <span className="text-sm">{r.cycleNo > 0 && `${r.at}ª compra: `}<b>{r.label}</b>{r.cycleNo > 0 && r.at === cfg.cycle && rewardProducts.length > 0 && <span className="block text-ink-muted">Vale para: {rewardProducts.join(', ')}</span>}</span>
              <Button size="md" disabled={busy} onClick={() => void run({ p_kind: 'REWARD', p_reward_at: r.at, p_cycle_no: r.cycleNo })}>Usar</Button>
            </div>
          ))}
        </section>

        <section>
          <h3 className="mb-1 font-medium text-ink">Cashback: {formatBRL(card.cashbackBalance)}</h3>
          {card.nextExpiry && <p className="mb-2 text-sm text-ink-muted">Vence em {dateOf(card.nextExpiry.date)}</p>}
          {card.cashbackBalance < cfg.cashback_min_use
            ? <p className="text-sm text-ink-muted">Pode ser usado a partir de {formatBRL(cfg.cashback_min_use)}.</p>
            : <div className="flex gap-2">
                <input className={INPUT} inputMode="decimal" placeholder="Valor a usar" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Valor do cashback a usar" />
                <Button variant="secondary" onClick={() => setAmount(card.cashbackBalance.toFixed(2).replace('.', ','))}>Tudo</Button>
                <Button disabled={busy || !canUseCash} onClick={() => void run({ p_kind: 'CASHBACK', p_amount: value })}>Usar</Button>
              </div>}
        </section>

        {uses.length > 0 && (
          <section>
            <h3 className="mb-2 font-medium text-ink">Usos</h3>
            <ul className="space-y-1 text-sm">
              {[...uses].sort((a, b) => b.at.localeCompare(a.at)).map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-2">
                  <span>{dateOf(u.at)} · {u.kind === 'REWARD' ? (u.cycle_no === 0 ? 'prêmio do Anota' : `prêmio da ${u.reward_at}ª compra`) : `cashback ${formatBRL(Number(u.amount))}`}</span>
                  {u.orderId ? <span className="text-ink-muted">no cardápio</span> : canVoid && <button type="button" className="text-ink-muted underline" disabled={busy} onClick={() => void voidUse(u.id)}>Desfazer</button>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </Panel>
    </Dialog>
  );
}

/** Moldura das janelas: título com X fixo em cima, conteúdo que rola e botões fixos embaixo. */
export function Panel({ title, subtitle, onClose, footer, children }: { title: string; subtitle?: string; onClose: () => void; footer?: ReactNode; children: ReactNode }) {
  return (
    <div className="dialog-panel flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0"><h2 className="text-lg font-semibold text-ink">{title}</h2>{subtitle && <p className="mt-0.5 text-sm text-ink-muted">{subtitle}</p>}</div>
        <button type="button" onClick={onClose} className="btn-ghost -mr-2 -mt-1 h-10 w-10 shrink-0 justify-center px-0" aria-label="Fechar"><X className="h-5 w-5" aria-hidden="true" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
    </div>
  );
}

const SECTION = 'mb-2 text-[15px] font-semibold text-ink';
const FIELD_LABEL = 'mb-1 block text-sm text-ink-muted';
const toText = (v: number) => String(v).replace('.', ',');
const toNum = (v: string) => { const n = Number(v.replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : NaN; };

type Goal = { at: string; label: string };
const toGoals = (list: LoyaltyReward[]): Goal[] => list.map((r) => ({ at: String(r.at), label: r.label }));

function GoalsEditor({ title, list, onChange }: { title: string; list: Goal[]; onChange: (list: Goal[]) => void }) {
  const set = (i: number, change: Partial<Goal>) => onChange(list.map((x, j) => (j === i ? { ...x, ...change } : x)));
  return (
    <section>
      <h3 className={SECTION}>{title}</h3>
      <div className="mb-1 grid grid-cols-[88px_1fr] gap-2 text-sm text-ink-muted"><span>Na compra</span><span>O cliente ganha</span></div>
      <div className="space-y-2">
        {list.map((r, i) => (
          <div key={i} className="grid grid-cols-[88px_1fr] gap-2">
            <input className={INPUT} inputMode="numeric" aria-label={`${title}, meta ${i + 1}: número da compra`} value={r.at} onChange={(e) => set(i, { at: e.target.value.replace(/\D/g, '') })} />
            <input className={INPUT} aria-label={`${title}, meta ${i + 1}: prêmio`} value={r.label} onChange={(e) => set(i, { label: e.target.value })} />
          </div>
        ))}
      </div>
    </section>
  );
}

function RulesDialog({ cfg, onClose, onSaved }: { cfg: LoyaltyConfig; onClose: () => void; onSaved: () => Promise<void> }) {
  const [enabled, setEnabled] = useState(cfg.enabled);
  const [cashOn, setCashOn] = useState(cfg.cashback_enabled);
  const [cashOnline, setCashOnline] = useState(cfg.cashback_online_only);
  const [cashDays, setCashDays] = useState(cfg.cashback_days);
  const [countPickup, setCountPickup] = useState(cfg.count_pickup);
  const [days, setDays] = useState(cfg.double_weekdays);
  const [chosen, setChosen] = useState(cfg.reward_products);
  // Números ficam como texto enquanto se digita (aceita "1,5" sem pular o vírgula)
  const [rewards, setRewards] = useState(() => toGoals(cfg.rewards));
  const [returning, setReturning] = useState(() => toGoals(cfg.returning_rewards));
  const [nums, setNums] = useState({ cashback_pct: toText(cfg.cashback_pct), cashback_min_use: toText(cfg.cashback_min_use), min_order: toText(cfg.min_order) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const products = useStockStore((s) => s.products);
  const shownProducts = products
    .filter((p) => p.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)) || a.name.localeCompare(b.name));
  const cycle = Math.max(...[...rewards, ...returning].map((r) => Number(r.at) || 0), 1);

  const save = async () => {
    const lists = [rewards, returning].map((list) => list.map((r) => ({ at: Math.round(Number(r.at)), label: r.label.trim() })));
    if (lists.flat().some((r) => !(r.at > 0) || !r.label)) return setError('Cada meta precisa do número da compra e do prêmio.');
    if (lists.some((list) => new Set(list.map((r) => r.at)).size !== list.length)) return setError('Duas metas estão na mesma compra.');
    const values = Object.fromEntries(Object.entries(nums).map(([k, v]) => [k, toNum(v)])) as Record<keyof typeof nums, number>;
    if (Object.values(values).some(Number.isNaN)) return setError('Confira os números: só algarismos, com vírgula se precisar.');
    setError(null);
    setBusy(true);
    const ok = await callRpc('save_loyalty_settings', {
      p_loyalty: normalizeLoyalty({ ...cfg, ...values, enabled, cashback_enabled: cashOn, cashback_online_only: cashOnline, cashback_days: cashDays, count_pickup: countPickup, double_weekdays: days, reward_products: chosen, rewards: lists[0]!, returning_rewards: lists[1]!, cycle: Math.max(...lists.flat().map((r) => r.at)) }),
    }, 'fidelidade');
    setBusy(false);
    if (ok !== null) await onSaved();
  };

  const numField = (key: keyof typeof nums, label: string, mode: 'decimal' | 'numeric' = 'decimal') => (
    <label><span className={FIELD_LABEL}>{label}</span>
      <input className={INPUT} inputMode={mode} value={nums[key]} onChange={(e) => setNums((n) => ({ ...n, [key]: e.target.value.replace(/[^\d,.]/g, '') }))} /></label>
  );

  return (
    <Dialog label="Regras da fidelidade" onClose={onClose}>
      <Panel title="Regras da fidelidade" subtitle="Valem para os pedidos do delivery e do cardápio." onClose={onClose}
        footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button disabled={busy} onClick={() => void save()}>{busy ? 'Salvando...' : 'Salvar'}</Button></>}>
        <section>
          <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-md p-3 ${cashOn ? 'bg-emerald-50' : 'bg-surface-muted'}`}>
            <span><span className="block font-semibold text-ink">{cashOn ? 'Cashback ligado' : 'Cashback desligado'}</span>
              <span className="text-sm text-ink-muted">{cashOn ? 'O cliente ganha e usa o saldo no próprio cardápio.' : 'Novos pedidos não geram saldo. Quem já tem pode usar até vencer.'}</span></span>
            <input type="checkbox" className="h-6 w-6 shrink-0 accent-brand-600" checked={cashOn} onChange={(e) => setCashOn(e.target.checked)} />
          </label>
          <p className="mb-1 mt-3 text-sm text-ink-muted">Prazo de expiração (cada pedido concluído renova)</p>
          <div className="flex flex-wrap gap-2">
            {[...new Set([15, 30, 45, 60, cfg.cashback_days])].sort((a, b) => a - b).map((d) => <FilterChip key={d} active={cashDays === d} onClick={() => setCashDays(d)}>{d} dias</FilterChip>)}
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {numField('cashback_pct', 'Percentual (%)')}
            {numField('cashback_min_use', 'Usar a partir de (R$, 0 = sempre)')}
          </div>
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-brand-600" checked={cashOnline} onChange={(e) => setCashOnline(e.target.checked)} />Só pedido pago online gera cashback (pode ser usado em qualquer pagamento)
          </label>
        </section>

        <label className={`flex cursor-pointer items-center justify-between gap-3 rounded-md p-3 ${enabled ? 'bg-emerald-50' : 'bg-surface-muted'}`}>
          <span><span className="block font-semibold text-ink">{enabled ? 'Cartão de compras ligado' : 'Cartão de compras desligado'}</span>
            <span className="text-sm text-ink-muted">{enabled ? 'O cliente vê o cartão no cardápio.' : 'Ligue quando os lanches do prêmio estiverem marcados.'}</span></span>
          <input type="checkbox" className="h-6 w-6 shrink-0 accent-brand-600" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        </label>

        <GoalsEditor title="Cliente novo: 1º cartão" list={rewards} onChange={setRewards} />
        <GoalsEditor title="Cliente antigo e 2º cartão em diante" list={returning} onChange={setReturning} />

        <section>
          <h3 className={SECTION}>O que conta no cartão</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {numField('min_order', 'Pedido mínimo para contar (R$)')}
          </div>
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink">
            <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={countPickup} onChange={(e) => setCountPickup(e.target.checked)} />Retirada na loja também conta
          </label>
        </section>

        <section>
          <h3 className={SECTION}>Dias em que a compra vale em dobro</h3>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_NAMES.map((n, d) => (
              <FilterChip key={d} active={days.includes(d)} onClick={() => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()))}>{n}</FilterChip>
            ))}
          </div>
        </section>

        <section>
          <h3 className={SECTION}>Lanches do prêmio de {cycle} compras <span className="font-normal text-ink-muted">({chosen.length} marcados)</span></h3>
          <label className="relative mb-2 block">
            <span className="sr-only">Buscar produto</span>
            <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-ink-muted" aria-hidden="true" />
            <input className={`${INPUT} pl-9`} placeholder="Buscar produto" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </label>
          {shownProducts.length === 0 ? <p className="text-sm text-ink-muted">Nenhum produto com esse nome.</p> : (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {shownProducts.map((p) => {
                const on = chosen.includes(p.id);
                return (
                  <label key={p.id} className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-md border px-3 text-sm ${on ? 'border-brand-600 bg-brand-50 text-ink' : 'border-line text-ink-secondary hover:bg-surface-muted'}`}>
                    <input type="checkbox" className="h-5 w-5 shrink-0 accent-brand-600" checked={on}
                      onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, p.id] : cur.filter((x) => x !== p.id)))} />
                    <span className="min-w-0 truncate">{p.name}</span>
                  </label>
                );
              })}
            </div>
          )}
        </section>
        {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      </Panel>
    </Dialog>
  );
}
