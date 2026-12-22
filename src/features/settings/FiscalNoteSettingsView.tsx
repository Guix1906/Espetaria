import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  HelpCircle,
  ListChecks,
  Plus,
  ReceiptText,
  Trash2,
} from 'lucide-react';
import { useStockStore } from '../../stores/useStockStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { loadFiscalConfig, saveFiscalConfig, type FiscalConfig } from '../fiscal/fiscalNotes';
import { FiscalIssuerCard } from './FiscalIssuerCard';
import { BRAND } from '../../lib/brand';
import { maskCnpj, maskPhone } from '../../lib/inputMasks';
import { SectionTabs } from '../../components/ui/SectionTabs';
import { StatusTag } from '../../components/ui/StatusTag';

type FiscalStep = 'config' | 'tax';
type ConfigSubTab = 'company' | 'fiscal';
type TaxSubTab = 'methods' | 'review' | 'validation';

interface FiscalCategory {
  id: string;
  name: string;
  ncm: string;
  cfop: string;
  csosn: string;
  origin: string;
}

interface FiscalState {
  // Dados da empresa
  cnpj: string;
  legalName: string;
  tradeName: string;
  phone: string;
  cep: string;
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
  // Dados fiscais
  stateRegistration: string;
  taxRegime: 'SIMPLES_NACIONAL' | 'MEI' | 'LUCRO_PRESUMIDO' | 'LUCRO_REAL';
  // Emissão pela Notaas (guardado no banco, junto com as categorias)
  issuer: Pick<FiscalConfig, 'mode' | 'taxReviewed' | 'series' | 'deliveryWithoutCpf'>;
  // Categorias tributárias
  categories: FiscalCategory[];
  productCategoryMap: Record<string, string>;
}

const BRAZIL_STATES = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

const DEFAULT_CATEGORIES: FiscalCategory[] = [
  { id: 'cat-prep', name: 'Alimentação preparada (Hambúrgueres / Porções)', ncm: '2106.90.90', cfop: '5102', csosn: '102', origin: '0' },
  { id: 'cat-pizza', name: 'Pizzas e Esfirras', ncm: '1905.90.90', cfop: '5102', csosn: '102', origin: '0' },
  { id: 'cat-drink', name: 'Bebidas com ST', ncm: '2202.10.00', cfop: '5405', csosn: '500', origin: '0' },
];

const STORAGE_KEY = `ponto.fiscal.config.v1.${BRAND.id}`;

function loadFiscalState(storeSettings: { name: string; cnpj: string; phone: string }): FiscalState {
  const isSanduba = BRAND.id === 'pontox';
  const base: FiscalState = {
    cnpj: isSanduba ? '24.818.910/0001-44' : storeSettings.cnpj || '',
    legalName: isSanduba ? 'G TEIXEIRA PEREIRA LTDA' : '',
    tradeName: isSanduba ? 'Sanduba do Del' : storeSettings.name || BRAND.shortName,
    phone: isSanduba ? '(99) 98177-2303' : storeSettings.phone || '',
    cep: isSanduba ? '65715000' : '',
    street: isSanduba ? 'Antonio coelho' : '',
    number: isSanduba ? '19' : '',
    neighborhood: isSanduba ? 'Centro' : '',
    city: isSanduba ? 'Lago da pedra' : '',
    state: isSanduba ? 'MA' : 'MA',
    stateRegistration: isSanduba ? '124928773' : '',
    taxRegime: 'SIMPLES_NACIONAL',
    issuer: { mode: 'TEST', taxReviewed: false, series: '', deliveryWithoutCpf: 'BLOCK' },
    categories: DEFAULT_CATEGORIES,
    productCategoryMap: {},
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<FiscalState>;
    return {
      ...base,
      ...parsed,
      categories: Array.isArray(parsed.categories) && parsed.categories.length ? parsed.categories : base.categories,
      productCategoryMap: parsed.productCategoryMap && typeof parsed.productCategoryMap === 'object' ? parsed.productCategoryMap : {},
      issuer: base.issuer,
    };
  } catch {
    return base;
  }
}

const FIELD = 'h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base sm:text-sm text-ink focus:border-brand-500 focus:outline-none';
const LABEL = 'mb-1 block text-sm font-semibold text-ink-secondary';

export const FiscalNoteSettingsView: React.FC = () => {
  const { settings, updateSettings } = useSettingsStore();
  const { products, categories: menuCategories } = useStockStore();

  const [step, setStep] = useState<FiscalStep>('config');
  const [configTab, setConfigTab] = useState<ConfigSubTab>('company');
  const [taxTab, setTaxTab] = useState<TaxSubTab>('methods');
  const [state, setState] = useState<FiscalState>(() => loadFiscalState(settings));
  const isMaster = useAuthStore((s) => s.currentProfile?.role) === 'MASTER';
  const [saveError, setSaveError] = useState<string | null>(null);
  // Só grava depois de ler: senão os códigos do contador seriam trocados pelas sugestões
  const [loaded, setLoaded] = useState(false);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  // Novo cadastro rápido de categoria tributária
  const [newCatName, setNewCatName] = useState('');
  const [newCatNcm, setNewCatNcm] = useState('2106.90.90');
  const [newCatCfop, setNewCatCfop] = useState('5102');
  const [newCatCsosn, setNewCatCsosn] = useState('102');

  const activeProducts = useMemo(() => products.filter((p) => p.active !== false), [products]);
  const unmappedProducts = useMemo(
    () => activeProducts.filter((p) => !state.productCategoryMap[p.id]),
    [activeProducts, state.productCategoryMap],
  );

  const companyConfigured = Boolean(
    state.cnpj.trim() && state.legalName.trim() && state.tradeName.trim() &&
    state.cep.trim() && state.street.trim() && state.number.trim() &&
    state.neighborhood.trim() && state.city.trim() && state.state.trim(),
  );
  const fiscalConfigured = Boolean(state.stateRegistration.trim()) && state.issuer.taxReviewed;
  const taxConfigured = activeProducts.length > 0 && unmappedProducts.length === 0;

  useEffect(() => {
    let alive = true;
    loadFiscalConfig().then((saved) => {
      if (!alive) return;
      if (saved) {
        setState((cur) => ({
          ...cur,
          categories: saved.categories?.length ? saved.categories : cur.categories,
          productCategoryMap: saved.productCategoryMap ?? cur.productCategoryMap,
          issuer: { ...cur.issuer, mode: saved.mode ?? 'TEST', taxReviewed: !!saved.taxReviewed, series: saved.series ?? '', deliveryWithoutCpf: saved.deliveryWithoutCpf ?? 'BLOCK' },
        }));
      }
      setLoaded(true);
    }).catch(() => { if (alive) setSaveError('Não foi possível ler a configuração fiscal. Recarregue a página antes de mudar algo.'); });
    return () => { alive = false; };
  }, []);

  const persist = (next: FiscalState, message?: string) => {
    const shared = next.categories !== state.categories || next.productCategoryMap !== state.productCategoryMap || next.issuer !== state.issuer;
    if (shared && (!loaded || !isMaster)) { setSaveError(isMaster ? 'Aguarde a configuração carregar.' : 'Só o proprietário muda a configuração das notas.'); return; }
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch { /* sem armazenamento */ }
    const announce = () => {
      if (!message) return;
      setFeedback(message);
      setTimeout(() => setFeedback((cur) => (cur === message ? null : cur)), 4000);
    };
    if (!shared) { announce(); return; }
    setSaveError(null);
    // Uma gravação por vez, na ordem dos cliques
    saving.current = saving.current
      .then(() => saveFiscalConfig({ ...next.issuer, categories: next.categories, productCategoryMap: next.productCategoryMap }))
      .then(announce)
      .catch((err: unknown) => setSaveError(`Não foi salvo: ${err instanceof Error ? err.message : 'sem conexão'}. Recarregue a página e tente de novo.`));
  };

  const patch = <K extends keyof FiscalState>(key: K, value: FiscalState[K]) => {
    persist({ ...state, [key]: value });
  };

  const saveCompanyData = (e: React.FormEvent) => {
    e.preventDefault();
    persist(state, 'Dados da empresa salvos.');
    updateSettings({
      name: state.tradeName.trim() || settings.name,
      cnpj: state.cnpj.trim(),
      phone: state.phone.trim(),
      address: `${state.street.trim()}, ${state.number.trim()} — ${state.neighborhood.trim()}, ${state.city.trim()}/${state.state.trim()}`,
    });
  };

  const applyCategoryToAll = () => {
    const nextMap: Record<string, string> = { ...state.productCategoryMap };
    const catNameById = Object.fromEntries(menuCategories.map((c) => [c.id, c.name.toLowerCase()]));
    for (const p of activeProducts) {
      const catName = catNameById[p.category_id] ?? '';
      if (catName.includes('pizza') || catName.includes('esfirra')) nextMap[p.id] = 'cat-pizza';
      else if (catName.includes('bebida')) nextMap[p.id] = 'cat-drink';
      else nextMap[p.id] = 'cat-prep';
    }
    persist({ ...state, productCategoryMap: nextMap }, `${activeProducts.length} itens configurados com as categorias do Simples Nacional.`);
  };

  const addFiscalCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    const cat: FiscalCategory = {
      id: `cat-${Date.now()}`,
      name: newCatName.trim(),
      ncm: newCatNcm.trim() || '2106.90.90',
      cfop: newCatCfop.trim() || '5102',
      csosn: newCatCsosn.trim() || '102',
      origin: '0',
    };
    setNewCatName('');
    persist({ ...state, categories: [...state.categories, cat] }, 'Categoria tributária criada.');
  };

  const removeFiscalCategory = (id: string) => {
    const nextMap = Object.fromEntries(Object.entries(state.productCategoryMap).filter(([, catId]) => catId !== id));
    persist({ ...state, categories: state.categories.filter((c) => c.id !== id), productCategoryMap: nextMap }, 'Categoria removida.');
  };

  const STEPS: { id: FiscalStep; label: string }[] = [
    { id: 'config', label: '1. Configuração' },
    { id: 'tax', label: '2. Categorias tributárias' },
  ];

  const handleAdvance = () => {
    if (step === 'config') {
      if (configTab === 'company') setConfigTab('fiscal');
      else setStep('tax');
    } else if (step === 'tax') {
      if (taxTab === 'methods') setTaxTab('review');
      else setTaxTab('validation');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Menu lateral das etapas */}
      <aside className="space-y-4">
        <nav aria-label="Etapas da nota fiscal" className="surface-card overflow-hidden divide-y divide-line">
          {STEPS.map((item) => {
            const active = step === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStep(item.id)}
                className={`flex min-h-[50px] w-full items-center justify-between px-4 text-left text-sm font-semibold transition-colors ${
                  active ? 'bg-brand-50 text-brand-700 border-l-4 border-l-brand-500' : 'text-ink-secondary hover:bg-surface-soft'
                }`}
              >
                <span>{item.label}</span>
                <ChevronRight className={`h-4 w-4 shrink-0 ${active ? 'text-brand-500' : 'text-ink-muted'}`} aria-hidden="true" />
              </button>
            );
          })}
        </nav>

        <div className="surface-card p-4 space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
            <HelpCircle className="h-4 w-4 text-brand-500" aria-hidden="true" />
            Dúvidas sobre notas fiscais?
          </h3>
          <p className="text-xs leading-relaxed text-ink-muted">
            Confira os documentos necessários junto ao seu contador para ativar a emissão de NFC-e.
          </p>
          <button
            type="button"
            onClick={() => setShowHelp((v) => !v)}
            className="btn-secondary min-h-[40px] w-full text-xs"
          >
            {showHelp ? 'Ocultar checklist' : 'Ver checklist fiscal'}
          </button>
          {showHelp && (
            <ul className="space-y-1.5 border-t border-line pt-3 text-xs text-ink-secondary">
              <li>• Inscrição Estadual ativa na SEFAZ-{state.state || 'MA'}</li>
              <li>• Certificado Digital A1 (arquivo `.PFX`) + senha</li>
              <li>• Conta na Notaas, com o certificado enviado lá</li>
              <li>• Regime tributário e NCM/CFOP revisados pelo contador</li>
            </ul>
          )}
        </div>
      </aside>

      {/* Conteúdo principal */}
      <div className="surface-card p-5 sm:p-6 space-y-5">
        {feedback && (
          <p className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-800" role="status">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
            {feedback}
          </p>
        )}

        {saveError && <p role="alert" className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-800"><AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{saveError}</p>}

        {/* ETAPA 1: CONFIGURAÇÃO */}
        {step === 'config' && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
                  <ReceiptText className="h-5 w-5 text-brand-500" aria-hidden="true" />
                  1. Configuração de Nota fiscal (NFC-e)
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  Confira os dados da empresa e a ligação com a Notaas, que envia as notas para a SEFAZ.
                </p>
              </div>
              <StatusTag kind={companyConfigured ? 'ready' : 'preparing'}>
                {companyConfigured ? 'Configurada' : 'Não configurada'}
              </StatusTag>
            </div>

            <SectionTabs
              label="Sub-abas de configuração fiscal"
              value={configTab}
              onChange={(id) => setConfigTab(id as ConfigSubTab)}
              items={[
                { id: 'company', label: 'Dados da empresa' },
                { id: 'fiscal', label: 'Dados fiscais' },
              ]}
            />

            {configTab === 'company' ? (
              <form onSubmit={saveCompanyData} className="space-y-5">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label htmlFor="nf-cnpj" className={LABEL}>CNPJ*</label>
                    <input id="nf-cnpj" className={FIELD} required value={state.cnpj} onChange={(e) => patch('cnpj', maskCnpj(e.target.value))} placeholder="00.000.000/0000-00" />
                  </div>
                  <div>
                    <label htmlFor="nf-legal" className={LABEL}>Razão Social*</label>
                    <input id="nf-legal" className={FIELD} required value={state.legalName} onChange={(e) => patch('legalName', e.target.value)} placeholder="Nome empresarial no CNPJ" />
                  </div>
                  <div>
                    <label htmlFor="nf-trade" className={LABEL}>Nome do estabelecimento*</label>
                    <input id="nf-trade" className={FIELD} required value={state.tradeName} onChange={(e) => patch('tradeName', e.target.value)} placeholder="Nome fantasia" />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  <div>
                    <label htmlFor="nf-phone" className={LABEL}>Telefone</label>
                    <input id="nf-phone" className={FIELD} value={state.phone} onChange={(e) => patch('phone', maskPhone(e.target.value))} placeholder="(99) 99999-9999" />
                    <p className="mt-1 text-xs text-ink-muted">Exibido no cabeçalho da nota. Deixe vazio para não exibir.</p>
                  </div>
                  <div>
                    <label htmlFor="nf-cep" className={LABEL}>CEP*</label>
                    <input id="nf-cep" className={FIELD} required value={state.cep} onChange={(e) => patch('cep', e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="00000000" />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_160px]">
                  <div>
                    <label htmlFor="nf-street" className={LABEL}>Rua*</label>
                    <input id="nf-street" className={FIELD} required value={state.street} onChange={(e) => patch('street', e.target.value)} placeholder="Nome da rua ou avenida" />
                  </div>
                  <div>
                    <label htmlFor="nf-number" className={LABEL}>Número*</label>
                    <input id="nf-number" className={FIELD} required value={state.number} onChange={(e) => patch('number', e.target.value)} placeholder="Nº" />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_120px]">
                  <div>
                    <label htmlFor="nf-neighborhood" className={LABEL}>Bairro*</label>
                    <input id="nf-neighborhood" className={FIELD} required value={state.neighborhood} onChange={(e) => patch('neighborhood', e.target.value)} placeholder="Bairro" />
                  </div>
                  <div>
                    <label htmlFor="nf-city" className={LABEL}>Cidade*</label>
                    <input id="nf-city" className={FIELD} required value={state.city} onChange={(e) => patch('city', e.target.value)} placeholder="Cidade" />
                  </div>
                  <div>
                    <label htmlFor="nf-state" className={LABEL}>Estado*</label>
                    <select id="nf-state" className={FIELD} value={state.state} onChange={(e) => patch('state', e.target.value)}>
                      {BRAZIL_STATES.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                  <button type="submit" className="btn-secondary min-h-[44px]">Salvar dados da empresa</button>
                  <button type="button" onClick={handleAdvance} className="btn-primary min-h-[44px]">Avançar</button>
                </div>
              </form>
            ) : (
              <FiscalIssuerCard
                issuer={state.issuer} canEdit={isMaster && loaded}
                onChange={(changes, message) => persist({ ...state, issuer: { ...state.issuer, ...changes } }, message)}
                company={[
                  ['Razão social', state.legalName], ['Nome fantasia', state.tradeName], ['CNPJ', state.cnpj], ['Inscrição estadual', state.stateRegistration],
                  ['Regime', 'Simples Nacional'], ['Endereço', `${state.street}, ${state.number}, ${state.neighborhood}`], ['Cidade', `${state.city}/${state.state}`],
                  ['CEP', state.cep], ['Código IBGE da cidade', BRAND.id === 'pontox' ? '2105708' : ''], ['Telefone', state.phone],
                ]}
              />
            )}
          </>
        )}

        {/* ETAPA 2: CATEGORIAS TRIBUTÁRIAS */}
        {step === 'tax' && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
                  <ListChecks className="h-5 w-5 text-brand-500" aria-hidden="true" />
                  2. Categorias tributárias
                </h2>
                <p className="mt-1 text-sm text-ink-muted">
                  Configure as categorias tributárias do seu cardápio de acordo com o regime tributário do Simples Nacional.
                </p>
              </div>
              <StatusTag kind={taxConfigured ? 'ready' : 'preparing'}>
                {taxConfigured ? 'Configurada' : 'Não configurada'}
              </StatusTag>
            </div>

            <SectionTabs
              label="Sub-abas de categorias tributárias"
              value={taxTab}
              onChange={(id) => setTaxTab(id as TaxSubTab)}
              items={[
                { id: 'methods', label: 'Formas de configurações' },
                { id: 'review', label: 'Revisão das categorias' },
                { id: 'validation', label: 'Validação das configurações' },
              ]}
            />

            {taxTab === 'methods' && (
              <div className="space-y-4">
                <p className="text-sm text-ink-secondary">Selecione a forma como você quer fazer a configuração tributária do seu cardápio.</p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-line bg-surface overflow-hidden">
                    <div className="flex flex-col items-center gap-2 p-6 text-center">
                      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                        <BookOpen className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-2xl font-bold text-ink">{activeProducts.length}</span>
                      <span className="text-sm text-ink-muted">Itens no cardápio</span>
                    </div>
                    <button type="button" onClick={applyCategoryToAll} className="w-full border-t border-line bg-surface-soft py-3 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                      Configurar todo o cardápio
                    </button>
                  </div>

                  <div className="rounded-xl border border-line bg-surface overflow-hidden">
                    <div className="flex flex-col items-center gap-2 p-6 text-center">
                      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                        <ListChecks className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-2xl font-bold text-ink">{unmappedProducts.length}</span>
                      <span className="text-sm text-ink-muted">Itens sem categorias tributárias</span>
                    </div>
                    <button type="button" onClick={() => setTaxTab('review')} className="w-full border-t border-line bg-surface-soft py-3 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                      Configurar os itens
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-5">
                  <div>
                    <h3 className="text-sm font-bold text-ink">Gerenciar configuração tributária</h3>
                    <p className="text-xs text-ink-muted">Acesse sua lista de categorias ({state.categories.length}), crie novas ou edite as que já existem.</p>
                  </div>
                  <button type="button" onClick={() => setTaxTab('review')} className="btn-secondary min-h-[40px]">
                    Gerenciar categorias
                  </button>
                </div>
              </div>
            )}

            {taxTab === 'review' && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <h3 className="text-sm font-bold text-ink">Categorias tributárias cadastradas</h3>
                  <div className="divide-y divide-line rounded-lg border border-line">
                    {state.categories.map((cat) => (
                      <div key={cat.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                        <div className="min-w-0">
                          <p className="font-semibold text-ink">{cat.name}</p>
                          <div className="mt-2 grid grid-cols-3 gap-2">
                            {([['ncm', 'NCM', 10], ['cfop', 'CFOP', 5], ['csosn', 'CSOSN', 3]] as const).map(([field, label, max]) => (
                              <label key={field} className="text-xs text-ink-muted">{label}
                                <input key={cat[field]} className="mt-0.5 h-11 w-full rounded-md border border-line-strong bg-surface px-2 text-base text-ink sm:text-sm" inputMode="numeric" maxLength={max} defaultValue={cat[field]} disabled={!isMaster}
                                  onBlur={(e) => { const value = e.target.value.trim(); if (value && value !== cat[field]) persist({ ...state, categories: state.categories.map((c) => (c.id === cat.id ? { ...c, [field]: value } : c)), issuer: { ...state.issuer, taxReviewed: false, mode: 'TEST' } }, 'Código salvo. Peça a conferência do contador.'); }} />
                              </label>
                            ))}
                          </div>
                        </div>
                        {state.categories.length > 1 && (
                          <button type="button" onClick={() => removeFiscalCategory(cat.id)} aria-label={`Remover ${cat.name}`} className="btn-secondary h-9 w-9 px-0 text-rose-700">
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <form onSubmit={addFiscalCategory} className="grid grid-cols-1 gap-3 rounded-lg border border-line bg-surface-soft p-4 md:grid-cols-[minmax(0,1.5fr)_130px_100px_100px_auto] md:items-end">
                  <div>
                    <label htmlFor="tax-new-name" className={LABEL}>Nova categoria</label>
                    <input id="tax-new-name" className={FIELD} value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="Ex.: Sobremesas" />
                  </div>
                  <div>
                    <label htmlFor="tax-new-ncm" className={LABEL}>NCM</label>
                    <input id="tax-new-ncm" className={FIELD} value={newCatNcm} onChange={(e) => setNewCatNcm(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="tax-new-cfop" className={LABEL}>CFOP</label>
                    <input id="tax-new-cfop" className={FIELD} value={newCatCfop} onChange={(e) => setNewCatCfop(e.target.value)} />
                  </div>
                  <div>
                    <label htmlFor="tax-new-csosn" className={LABEL}>CSOSN</label>
                    <input id="tax-new-csosn" className={FIELD} value={newCatCsosn} onChange={(e) => setNewCatCsosn(e.target.value)} />
                  </div>
                  <button type="submit" className="btn-primary min-h-[44px]">
                    <Plus className="h-4 w-4" aria-hidden="true" />Adicionar
                  </button>
                </form>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-ink">Vínculo por item do cardápio ({activeProducts.length})</h3>
                    <button type="button" onClick={applyCategoryToAll} className="btn-secondary min-h-[38px] text-xs">Aplicar automático</button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-line rounded-lg border border-line">
                    {activeProducts.slice(0, 100).map((p) => (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                        <span className="truncate font-medium text-ink">{p.name}</span>
                        <select
                          className="h-9 rounded-md border border-line-strong bg-surface px-2 text-xs text-ink"
                          value={state.productCategoryMap[p.id] ?? ''}
                          onChange={(e) => persist({ ...state, productCategoryMap: { ...state.productCategoryMap, [p.id]: e.target.value } })}
                        >
                          <option value="">Sem categoria</option>
                          {state.categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {taxTab === 'validation' && (
              <div className="space-y-3">
                {[
                  { ok: companyConfigured, title: 'Dados da empresa', desc: `${state.legalName || 'Não informado'} · CNPJ ${state.cnpj || '—'}` },
                  { ok: fiscalConfigured, title: 'Conferência do contador', desc: fiscalConfigured ? 'Códigos de imposto conferidos.' : 'Falta marcar que o contador conferiu os códigos de imposto.' },
                  { ok: taxConfigured, title: 'Categorias tributárias dos itens', desc: taxConfigured ? `Todos os ${activeProducts.length} itens ativos estão vinculados.` : `${unmappedProducts.length} item(ns) ainda sem categoria tributária.` },
                ].map((row) => (
                  <div key={row.title} className="flex items-start justify-between gap-3 rounded-lg border border-line p-4">
                    <div className="flex items-start gap-2.5">
                      <FileCheck2 className={`mt-0.5 h-5 w-5 shrink-0 ${row.ok ? 'text-emerald-600' : 'text-amber-600'}`} aria-hidden="true" />
                      <div>
                        <p className="text-sm font-semibold text-ink">{row.title}</p>
                        <p className="text-xs text-ink-muted">{row.desc}</p>
                      </div>
                    </div>
                    <StatusTag kind={row.ok ? 'ready' : 'preparing'}>{row.ok ? 'OK' : 'Pendente'}</StatusTag>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end border-t border-line pt-4">
              <button type="button" onClick={handleAdvance} className="btn-primary min-h-[44px]">Avançar</button>
            </div>
          </>
        )}

      </div>
    </div>
  );
};
