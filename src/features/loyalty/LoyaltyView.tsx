import { useCallback, useEffect, useMemo, useState } from 'react';
import { Gift, RefreshCw, Search, Settings, Users, Wallet } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { FilterChip } from '../../components/ui/FilterChip';
import { KpiCard } from '../../components/ui/KpiCard';
import { PageHeader } from '../../components/ui/PageHeader';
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
  type LoyaltyCard, type LoyaltyConfig, type LoyaltyOrder, type LoyaltyUse,
} from './loyalty';

type Filter = 'ALL' | 'PRIZE' | 'CASHBACK' | 'AWAY';
type Use = LoyaltyUse & { phone: string };
const INPUT = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink';
const maskPhone = (p: string) => (p.length === 11 ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : p.length === 10 ? `(${p.slice(0, 2)}) ${p.slice(2, 6)}-${p.slice(6)}` : p);
const dateOf = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

async function loadLoyalty() {
  const since = new Date(Date.now() - 400 * 86_400_000).toISOString();
  type OrderRow = { phone: string; customer_name: string; created_at: string; subtotal: number; status: string; order_type: string; paid_at: string | null };
  type UseRow = { id: string; phone: string; kind: 'REWARD' | 'CASHBACK'; reward_at: number | null; cycle_no: number | null; amount: number; created_at: string };
  const [settings, orders, uses] = await Promise.all([
    supabase.from('restaurant_settings').select('loyalty').limit(1).maybeSingle(),
    fetchAll<OrderRow>((a, b) => supabase.from('delivery_orders').select('phone, customer_name, created_at, subtotal, status, order_type, paid_at').gte('created_at', since).order('id').range(a, b) as never),
    fetchAll<UseRow>((a, b) => supabase.from('loyalty_redemptions').select('id, phone, kind, reward_at, cycle_no, amount, created_at').is('voided_at', null).order('id').range(a, b) as never),
  ]);
  if (settings.error) throw new Error(/loyalty/.test(settings.error.message) ? 'A fidelidade ainda não foi instalada no banco (002_fidelidade.sql).' : settings.error.message);
  return {
    config: normalizeLoyalty(settings.data?.loyalty ?? DEFAULT_LOYALTY),
    orders: orders.map<LoyaltyOrder>((o) => ({ at: o.created_at, subtotal: Number(o.subtotal), status: o.status, type: o.order_type, paid: Boolean(o.paid_at), customerName: o.customer_name, phone: o.phone })),
    uses: uses.map<Use>((u) => ({ id: u.id, phone: u.phone, kind: u.kind, reward_at: u.reward_at, cycle_no: u.cycle_no, amount: Number(u.amount), at: u.created_at })),
  };
}

/** Programa de fidelidade (Sanduba do Del): clientes pelo WhatsApp, prêmios e cashback. */
export function LoyaltyView() {
  const role = useAuthStore((s) => s.currentProfile.role);
  const canEdit = role === 'MASTER' || role === 'GERENTE';
  const [data, setData] = useState<{ config: LoyaltyConfig; orders: LoyaltyOrder[]; uses: Use[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<LoyaltyCard | null>(null);
  const [editing, setEditing] = useState(false);

  const reload = useCallback(async () => {
    if (!isSupabaseConfigured) { setData({ config: DEFAULT_LOYALTY, orders: [], uses: [] }); setLoading(false); return; }
    setLoading(true); setError(null);
    try { setData(await loadLoyalty()); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const cards = useMemo(() => (data ? buildCards(data.orders, data.uses, data.config) : []), [data]);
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
    <div className="page-layout">
      <PageHeader
        icon={Gift}
        title="Fidelidade"
        description={cfg.enabled
          ? `Cartão de ${cfg.cycle} compras · ${cfg.rewards.map((r) => `${r.at}ª: ${r.label.toLowerCase()}`).join(' · ')} · cashback ${cfg.cashback_pct}%`
          : 'Programa desligado: o cliente ainda não vê nada no cardápio.'}
        actions={<>
          <Button variant="ghost" onClick={() => void reload()}><RefreshCw className="mr-1 inline h-4 w-4" />Atualizar</Button>
          {canEdit && <Button variant="secondary" onClick={() => setEditing(true)}><Settings className="mr-1 inline h-4 w-4" />Regras</Button>}
        </>}
      />
      {error && <p role="alert" className="rounded-md bg-danger-50 p-3 text-sm text-danger-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Clientes" value={cards.length} icon={Users} />
        <KpiCard label="Com prêmio para usar" value={cards.filter((c) => c.available.length).length} icon={Gift} />
        <KpiCard label="Cashback em aberto" value={formatBRL(cards.reduce((s, c) => s + c.cashbackBalance, 0))} icon={Wallet} />
        <KpiCard label="Sumidos há 30 dias" value={cards.filter((c) => (daysSince(c.lastOrderAt) ?? 0) >= 30).length} icon={Users} />
      </div>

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
              {shown.map((c) => {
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

      {openCard && <CustomerDialog card={openCard} cfg={cfg} uses={(data?.uses ?? []).filter((u) => u.phone === openCard.phone)} canVoid={canEdit} onClose={() => setOpen(null)} onChanged={reload} />}
      {editing && <RulesDialog cfg={cfg} onClose={() => setEditing(false)} onSaved={async () => { setEditing(false); await reload(); }} />}
    </div>
  );
}

function CustomerDialog({ card, cfg, uses, canVoid, onClose, onChanged }: { card: LoyaltyCard; cfg: LoyaltyConfig; uses: Use[]; canVoid: boolean; onClose: () => void; onChanged: () => Promise<void> }) {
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
      <div className="dialog-panel max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-5">
        <div>
          <h2 className="text-lg font-semibold text-ink">{card.name || 'Sem nome'}</h2>
          <p className="text-sm text-ink-muted">{maskPhone(card.phone)} · {card.orders} pedidos · {formatBRL(card.spent)} em produtos</p>
        </div>
        <div>
          <p className="text-sm text-ink">Cartão {card.cycleNo > 1 ? `(${card.cycleNo}ª volta) ` : ''}<span className="font-mono">{card.inCycle}/{cfg.cycle}</span>{card.next && ` · faltam ${card.next.missing} para ${card.next.label.toLowerCase()}`}</p>
          <div className="mt-2 flex flex-wrap gap-1" aria-hidden="true">
            {Array.from({ length: cfg.cycle }, (_, i) => (
              <span key={i} className={`flex h-7 w-7 items-center justify-center rounded text-xs font-mono ${i < card.inCycle ? 'bg-brand-600 text-white' : 'bg-surface-muted text-ink-muted'} ${cfg.rewards.some((r) => r.at === i + 1) ? 'ring-2 ring-brand-300' : ''}`}>{i + 1}</span>
            ))}
          </div>
        </div>

        <label className="block text-sm"><span className="text-ink-muted">Pedido (opcional)</span>
          <input className={INPUT} placeholder="Nº do pedido em que foi usado" value={ref} onChange={(e) => setRef(e.target.value)} /></label>

        <section>
          <h3 className="mb-2 font-medium text-ink">Prêmios para usar</h3>
          {card.available.length === 0 ? <p className="text-sm text-ink-muted">Nenhum no momento.</p> : card.available.map((r) => (
            <div key={`${r.cycleNo}-${r.at}`} className="mb-2 flex items-center justify-between gap-3 rounded-md bg-surface-muted p-3">
              <span className="text-sm">{r.at}ª compra: <b>{r.label}</b>{r.at === cfg.cycle && rewardProducts.length > 0 && <span className="block text-ink-muted">Vale para: {rewardProducts.join(', ')}</span>}</span>
              <Button size="md" disabled={busy} onClick={() => void run({ p_kind: 'REWARD', p_reward_at: r.at, p_cycle_no: r.cycleNo })}>Usar</Button>
            </div>
          ))}
        </section>

        <section>
          <h3 className="mb-1 font-medium text-ink">Cashback: {formatBRL(card.cashbackBalance)}</h3>
          {card.nextExpiry && <p className="mb-2 text-sm text-ink-muted">{formatBRL(card.nextExpiry.amount)} vence em {dateOf(card.nextExpiry.date)}</p>}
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
                  <span>{dateOf(u.at)} · {u.kind === 'REWARD' ? `prêmio da ${u.reward_at}ª compra` : `cashback ${formatBRL(Number(u.amount))}`}</span>
                  {canVoid && <button type="button" className="text-ink-muted underline" disabled={busy} onClick={() => void voidUse(u.id)}>Desfazer</button>}
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex justify-end"><Button variant="ghost" onClick={onClose}>Fechar</Button></div>
      </div>
    </Dialog>
  );
}

function RulesDialog({ cfg, onClose, onSaved }: { cfg: LoyaltyConfig; onClose: () => void; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<LoyaltyConfig>(cfg);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('');
  const products = useStockStore((s) => s.products);
  const set = <K extends keyof LoyaltyConfig>(k: K, v: LoyaltyConfig[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const num = (v: string) => Math.max(0, Number(v.replace(',', '.')) || 0);
  const save = async () => {
    setBusy(true);
    const ok = await callRpc('save_loyalty_settings', { p_loyalty: normalizeLoyalty(draft) }, 'fidelidade');
    setBusy(false);
    if (ok !== null) await onSaved();
  };
  const shownProducts = products.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <Dialog label="Regras da fidelidade" onClose={onClose}>
      <div className="dialog-panel max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto p-5">
        <h2 className="text-lg font-semibold text-ink">Regras da fidelidade</h2>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={draft.enabled} onChange={(e) => set('enabled', e.target.checked)} />Programa ligado (o cliente vê o cartão no cardápio)</label>

        <fieldset className="space-y-2">
          <legend className="mb-1 font-medium text-ink">Metas do cartão ({draft.cycle} compras)</legend>
          {draft.rewards.map((r, i) => (
            <div key={i} className="flex gap-2">
              <input className={`${INPUT.replace('w-full', '')} w-20 shrink-0`} inputMode="numeric" aria-label="Compra nº" value={r.at} onChange={(e) => set('rewards', draft.rewards.map((x, j) => (j === i ? { ...x, at: Math.round(num(e.target.value)) } : x)))} />
              <input className={INPUT} aria-label="Prêmio" value={r.label} onChange={(e) => set('rewards', draft.rewards.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            </div>
          ))}
        </fieldset>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <label><span className="text-ink-muted">Cashback (%)</span><input className={INPUT} inputMode="decimal" value={draft.cashback_pct} onChange={(e) => set('cashback_pct', num(e.target.value))} /></label>
          <label><span className="text-ink-muted">Cashback vale (dias)</span><input className={INPUT} inputMode="numeric" value={draft.cashback_days} onChange={(e) => set('cashback_days', Math.round(num(e.target.value)))} /></label>
          <label><span className="text-ink-muted">Usar cashback a partir de (R$)</span><input className={INPUT} inputMode="decimal" value={draft.cashback_min_use} onChange={(e) => set('cashback_min_use', num(e.target.value))} /></label>
          <label><span className="text-ink-muted">Pedido mínimo para contar (R$)</span><input className={INPUT} inputMode="decimal" value={draft.min_order} onChange={(e) => set('min_order', num(e.target.value))} /></label>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-brand-600" checked={draft.count_pickup} onChange={(e) => set('count_pickup', e.target.checked)} />Retirada na loja também conta</label>

        <fieldset>
          <legend className="mb-1 font-medium text-ink">Dias em que a compra vale em dobro</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAY_NAMES.map((n, d) => (
              <FilterChip key={d} active={draft.double_weekdays.includes(d)} onClick={() => set('double_weekdays', draft.double_weekdays.includes(d) ? draft.double_weekdays.filter((x) => x !== d) : [...draft.double_weekdays, d].sort())}>{n}</FilterChip>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-1 font-medium text-ink">Lanches do prêmio de {draft.cycle} compras ({draft.reward_products.length})</legend>
          <input className={`${INPUT} mb-2`} placeholder="Buscar produto" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {shownProducts.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={draft.reward_products.includes(p.id)}
                  onChange={(e) => set('reward_products', e.target.checked ? [...draft.reward_products, p.id] : draft.reward_products.filter((x) => x !== p.id))} />
                {p.name}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button disabled={busy} onClick={() => void save()}>Salvar</Button>
        </div>
      </div>
    </Dialog>
  );
}
