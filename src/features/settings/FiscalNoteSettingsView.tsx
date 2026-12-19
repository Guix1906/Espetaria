import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  FileCheck2,
  HelpCircle,
  ListChecks,
  Minus,
  Plus,
  ReceiptText,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useStockStore } from '../../stores/useStockStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { BRAND } from '../../lib/brand';
import { maskCnpj, maskPhone } from '../../lib/inputMasks';
import { SectionTabs } from '../../components/ui/SectionTabs';
import { StatusTag } from '../../components/ui/StatusTag';

type FiscalStep = 'config' | 'tax' | 'permissions';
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

interface FiscalPermissions {
  MASTER: { emit: boolean; cancel: boolean; view: boolean; configure: boolean };
  GERENTE: { emit: boolean; cancel: boolean; view: boolean; configure: boolean };
  CAIXA: { emit: boolean; cancel: boolean; view: boolean; configure: boolean };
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
  ibsCbsRegime: string;
  ibsRate: string;
  cbsRate: string;
  apurationMonth: string;
  apurationYear: string;
  footerMessage: string;
  testMode: boolean;
  environment: 'HOMOLOGACAO' | 'PRODUCAO';
  series: string;
  nextNumber: string;
  cscId: string;
  cscToken: string;
  certificateFileName: string;
  certificatePasswordSet: boolean;
  // Categorias tributárias
  categories: FiscalCategory[];
  productCategoryMap: Record<string, string>;
  // Permissões
  permissions: FiscalPermissions;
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

const DEFAULT_PERMISSIONS: FiscalPermissions = {
  MASTER: { emit: true, cancel: true, view: true, configure: true },
  GERENTE: { emit: true, cancel: true, view: true, configure: false },
  CAIXA: { emit: true, cancel: false, view: true, configure: false },
};

const STORAGE_KEY = `ponto.fiscal.config.v1.${BRAND.id}`;

export function loadFiscalState(storeSettings: { name: string; cnpj: string; phone: string }): FiscalState {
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
    ibsCbsRegime: '0',
    ibsRate: '0,00%',
    cbsRate: '0,00%',
    apurationMonth: '',
    apurationYear: '',
    footerMessage: isSanduba ? 'TUDO QUANTO FIZER PROSPERARA SLM 1 3' : '',
    testMode: false,
    environment: 'PRODUCAO',
    series: isSanduba ? '100' : '1',
    nextNumber: isSanduba ? '15484' : '1',
    cscId: isSanduba ? '1' : '',
    cscToken: '',
    certificateFileName: isSanduba ? 'Certificado digital cadastrado com sucesso!' : '',
    certificatePasswordSet: false,
    categories: DEFAULT_CATEGORIES,
    productCategoryMap: {},
    permissions: DEFAULT_PERMISSIONS,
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
      permissions: parsed.permissions ?? base.permissions,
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
  const [certPasswordDraft, setCertPasswordDraft] = useState('');
  const [showCertPassword, setShowCertPassword] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [showCscHelp, setShowCscHelp] = useState(false);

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
  const fiscalConfigured = Boolean(
    state.stateRegistration.trim() && state.cscId.trim() && state.cscToken.trim() && state.certificateFileName.trim(),
  );
  const taxConfigured = activeProducts.length > 0 && unmappedProducts.length === 0;

  const persist = (next: FiscalState, message?: string) => {
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch { /* sem armazenamento */ }
    if (message) {
      setFeedback(message);
      setTimeout(() => setFeedback((cur) => (cur === message ? null : cur)), 4000);
    }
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

  const saveFiscalData = (e: React.FormEvent) => {
    e.preventDefault();
    const next: FiscalState = {
      ...state,
      certificatePasswordSet: state.certificatePasswordSet || certPasswordDraft.trim().length > 0,
    };
    setCertPasswordDraft('');
    persist(next, 'Dados fiscais salvos neste aparelho.');
  };

  const handleCertFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    persist({ ...state, certificateFileName: file.name }, `Certificado "${file.name}" selecionado.`);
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

  const togglePermission = (role: keyof FiscalPermissions, key: keyof FiscalPermissions['MASTER']) => {
    persist({
      ...state,
      permissions: {
        ...state.permissions,
        [role]: { ...state.permissions[role], [key]: !state.permissions[role][key] },
      },
    });
  };

  const STEPS: { id: FiscalStep; label: string }[] = [
    { id: 'config', label: '1. Configuração' },
    { id: 'tax', label: '2. Categorias tributárias' },
    { id: 'permissions', label: '3. Permissões' },
  ];

  const handleAdvance = () => {
    if (step === 'config') {
      if (configTab === 'company') setConfigTab('fiscal');
      else setStep('tax');
    } else if (step === 'tax') {
      if (taxTab === 'methods') setTaxTab('review');
      else if (taxTab === 'review') setTaxTab('validation');
      else setStep('permissions');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Menu lateral das 3 etapas */}
      <aside className="space-y-4">
        <nav aria-label="Etapas da Nota Fiscal" className="surface-card overflow-hidden divide-y divide-line">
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
              <li>• Código de Segurança do Contribuinte (CSC) e ID/Token</li>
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
                  Configure os dados do estabelecimento, certificado digital e credenciais da SEFAZ.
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

                <div className="rounded-lg border border-line bg-surface-soft p-4">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-ink-secondary" aria-hidden="true" />
                    <div className="space-y-1 text-xs leading-relaxed text-ink-secondary">
                      <p className="font-bold text-ink">Dados fiscais</p>
                      <p>Antes de prosseguir para a etapa &ldquo;Dados fiscais&rdquo; do formulário, certifique-se de ter em mãos:</p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        <li>Código de Segurança do Contribuinte (CSC) e Token</li>
                        <li>Inscrição Estadual</li>
                        <li>O arquivo do Certificado Digital (`.PFX`)</li>
                        <li>Senha do Certificado Digital</li>
                      </ul>
                      <p>Caso tenha dúvidas, consulte o seu contador para orientação.</p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                  <button type="submit" className="btn-secondary min-h-[44px]">Salvar dados da empresa</button>
                  <button type="button" onClick={handleAdvance} className="btn-primary min-h-[44px]">Avançar</button>
                </div>
              </form>
            ) : (
              <form onSubmit={saveFiscalData} className="space-y-5">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="nf-cert-pw" className={LABEL}>Senha do certificado*</label>
                    <div className="relative">
                      <input
                        id="nf-cert-pw"
                        type={showCertPassword ? 'text' : 'password'}
                        className={`${FIELD} pr-11`}
                        value={certPasswordDraft}
                        onChange={(e) => setCertPasswordDraft(e.target.value)}
                        placeholder={state.certificatePasswordSet ? 'Senha já informada (digite para trocar)' : 'Digite a senha do certificado (.pfx)'}
                      />
                      <button
                        type="button"
                        onClick={() => setShowCertPassword((v) => !v)}
                        aria-label={showCertPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:text-ink"
                      >
                        {showCertPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="nf-regime" className={LABEL}>Código de Regime Tributário (CRT)*</label>
                    <select id="nf-regime" className={FIELD} value={state.taxRegime} onChange={(e) => patch('taxRegime', e.target.value as FiscalState['taxRegime'])}>
                      <option value="SIMPLES_NACIONAL">Simples Nacional</option>
                      <option value="MEI">MEI</option>
                      <option value="LUCRO_PRESUMIDO">Lucro Presumido</option>
                      <option value="LUCRO_REAL">Lucro Real</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_160px_160px]">
                  <div>
                    <label htmlFor="nf-ibscbs" className={LABEL}>Regime de apuração IBS/CBS</label>
                    <select id="nf-ibscbs" className={FIELD} value={state.ibsCbsRegime} onChange={(e) => patch('ibsCbsRegime', e.target.value)}>
                      <option value="0">0 - Regime padrão (Default)</option>
                      <option value="1">1 - Regime específico</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="nf-ibs-rate" className={LABEL}>Alíquota IBS (%)</label>
                    <input id="nf-ibs-rate" className={FIELD} value={state.ibsRate} onChange={(e) => patch('ibsRate', e.target.value)} placeholder="0,00%" />
                  </div>
                  <div>
                    <label htmlFor="nf-cbs-rate" className={LABEL}>Alíquota CBS (%)</label>
                    <input id="nf-cbs-rate" className={FIELD} value={state.cbsRate} onChange={(e) => patch('cbsRate', e.target.value)} placeholder="0,00%" />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <span className={LABEL}>Período de apuração</span>
                    <div className="grid grid-cols-2 gap-3">
                      <select aria-label="Mês de apuração" className={FIELD} value={state.apurationMonth} onChange={(e) => patch('apurationMonth', e.target.value)}>
                        <option value="">Mês</option>
                        {['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'].map((m, i) => (
                          <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>
                        ))}
                      </select>
                      <select aria-label="Ano de apuração" className={FIELD} value={state.apurationYear} onChange={(e) => patch('apurationYear', e.target.value)}>
                        <option value="">Ano</option>
                        {['2025','2026','2027','2028'].map((y) => <option key={y} value={y}>{y}</option>)}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="nf-csc-token" className={LABEL}>Código de Segurança do Contribuinte (CSC)*</label>
                    <input id="nf-csc-token" className={FIELD} value={state.cscToken} onChange={(e) => patch('cscToken', e.target.value)} placeholder="Cole o código CSC da SEFAZ" />
                    <button type="button" onClick={() => setShowCscHelp((v) => !v)} className="mt-1 text-xs font-medium text-brand-700 underline underline-offset-2 hover:text-brand-600">
                      Como gerar o CSC
                    </button>
                    {showCscHelp && (
                      <p className="mt-1.5 rounded-md border border-line bg-surface-soft px-3 py-2 text-xs text-ink-secondary">
                        O CSC e o Identificador (ID Token) são gerados no portal da SEFAZ-{state.state || 'MA'} com o certificado digital ou conta do contador.
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_180px_200px]">
                  <div>
                    <label htmlFor="nf-csc-id" className={LABEL}>Identificador do CSC*</label>
                    <input id="nf-csc-id" className={FIELD} value={state.cscId} onChange={(e) => patch('cscId', e.target.value)} placeholder="Ex.: 1" />
                    <p className="mt-1 text-xs text-ink-muted">O token é gerado junto com o CSC.</p>
                  </div>
                  <div>
                    <label htmlFor="nf-series" className={LABEL}>Série da NFCe*</label>
                    <div className="flex h-11 items-center overflow-hidden rounded-md border border-line-strong bg-surface">
                      <button
                        type="button"
                        aria-label="Diminuir série"
                        onClick={() => patch('series', String(Math.max(1, (parseInt(state.series, 10) || 1) - 1)))}
                        className="flex h-full w-10 shrink-0 items-center justify-center bg-surface-muted text-ink-secondary hover:bg-line"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <input
                        id="nf-series"
                        className="h-full w-full min-w-0 bg-transparent px-2 text-center font-mono text-sm font-semibold text-ink focus:outline-none"
                        value={state.series}
                        onChange={(e) => patch('series', e.target.value.replace(/\D/g, ''))}
                      />
                      <button
                        type="button"
                        aria-label="Aumentar série"
                        onClick={() => patch('series', String((parseInt(state.series, 10) || 0) + 1))}
                        className="flex h-full w-10 shrink-0 items-center justify-center bg-surface-muted text-ink-secondary hover:bg-line"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-ink-muted">Clique para digitar.</p>
                  </div>
                  <div>
                    <label htmlFor="nf-next" className={LABEL}>Próximo número da NFCe*</label>
                    <div className="flex h-11 items-center overflow-hidden rounded-md border border-line-strong bg-surface">
                      <button
                        type="button"
                        aria-label="Diminuir próximo número"
                        onClick={() => patch('nextNumber', String(Math.max(1, (parseInt(state.nextNumber, 10) || 1) - 1)))}
                        className="flex h-full w-10 shrink-0 items-center justify-center bg-surface-muted text-ink-secondary hover:bg-line"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <input
                        id="nf-next"
                        className="h-full w-full min-w-0 bg-transparent px-2 text-center font-mono text-sm font-semibold text-ink focus:outline-none"
                        value={state.nextNumber}
                        onChange={(e) => patch('nextNumber', e.target.value.replace(/\D/g, ''))}
                      />
                      <button
                        type="button"
                        aria-label="Aumentar próximo número"
                        onClick={() => patch('nextNumber', String((parseInt(state.nextNumber, 10) || 0) + 1))}
                        className="flex h-full w-10 shrink-0 items-center justify-center bg-surface-muted text-ink-secondary hover:bg-line"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-ink-muted">Clique para digitar.</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label htmlFor="nf-ie" className={LABEL}>Inscrição Estadual*</label>
                    <input id="nf-ie" className={FIELD} value={state.stateRegistration} onChange={(e) => patch('stateRegistration', e.target.value)} placeholder="Número da IE" />
                    <p className="mt-1 text-xs text-ink-muted">Consulte o site da Secretaria da Fazenda do seu estado.</p>
                  </div>
                  <div>
                    <label htmlFor="nf-footer" className={LABEL}>Mensagem do rodapé da nota</label>
                    <input
                      id="nf-footer"
                      className={FIELD}
                      maxLength={140}
                      value={state.footerMessage}
                      onChange={(e) => patch('footerMessage', e.target.value)}
                      placeholder="Ex.: Obrigado pela preferência!"
                    />
                    <p className="mt-1 text-xs text-ink-muted">Máximo de 140 caracteres ({state.footerMessage.length}/140).</p>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-3 pt-1">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={state.testMode}
                    onClick={() => {
                      const nextTest = !state.testMode;
                      persist({ ...state, testMode: nextTest, environment: nextTest ? 'HOMOLOGACAO' : 'PRODUCAO' });
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${state.testMode ? 'bg-brand-500' : 'bg-line-strong'}`}
                  >
                    <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${state.testMode ? 'translate-x-6' : 'translate-x-1'}`} />
                  </button>
                  <span className="text-sm font-semibold text-ink">Emitir notas em modo de teste (homologação)</span>
                </label>

                <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-brand-500/50 bg-brand-50/40 px-4 py-7 text-center hover:bg-brand-50/70">
                  <FileCheck2 className="h-7 w-7 text-brand-500" aria-hidden="true" />
                  <span className="text-sm font-semibold text-ink">
                    {state.certificateFileName || 'Clique para enviar o Certificado Digital A1 (.PFX)'}
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Clique para substituir ou selecionar o arquivo .pfx
                  </span>
                  <input type="file" accept=".pfx,.p12" className="sr-only" onChange={handleCertFile} />
                </label>

                <p className="text-xs text-ink-muted">
                  Por segurança, a senha do certificado e o código CSC não ficam gravados em código público. Eles ficam salvos apenas no seu aparelho até conectarmos o emissor fiscal na nuvem.
                </p>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                  <button type="button" onClick={() => setConfigTab('company')} className="btn-secondary min-h-[44px]">Voltar</button>
                  <button type="submit" className="btn-primary min-h-[44px]">Salvar</button>
                </div>
              </form>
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
                          <p className="font-mono text-xs text-ink-muted">NCM {cat.ncm} · CFOP {cat.cfop} · CSOSN {cat.csosn} · Origem {cat.origin}</p>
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
                  { ok: fiscalConfigured, title: 'Dados fiscais e Certificado A1', desc: fiscalConfigured ? `IE ${state.stateRegistration} · Certificado ${state.certificateFileName}` : 'Falta informar IE, CSC/Token e arquivo .PFX.' },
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

        {/* ETAPA 3: PERMISSÕES */}
        {step === 'permissions' && (
          <>
            <div className="border-b border-line pb-4">
              <h2 className="flex items-center gap-2 text-lg font-bold text-ink">
                <ShieldCheck className="h-5 w-5 text-brand-500" aria-hidden="true" />
                3. Permissões de Nota fiscal
              </h2>
              <p className="mt-1 text-sm text-ink-muted">Defina quem pode emitir, cancelar, consultar ou alterar as configurações fiscais.</p>
            </div>

            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="bg-surface-soft text-left text-xs font-semibold uppercase text-ink-muted">
                  <tr>
                    <th className="px-4 py-3">Perfil</th>
                    <th className="px-4 py-3 text-center">Emitir NFC-e</th>
                    <th className="px-4 py-3 text-center">Cancelar</th>
                    <th className="px-4 py-3 text-center">Consultar</th>
                    <th className="px-4 py-3 text-center">Configurar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {([
                    ['MASTER', 'Proprietário (Master)'],
                    ['GERENTE', 'Gerente'],
                    ['CAIXA', 'Caixa'],
                  ] as const).map(([role, label]) => (
                    <tr key={role}>
                      <td className="px-4 py-3 font-semibold text-ink">{label}</td>
                      {(['emit', 'cancel', 'view', 'configure'] as const).map((perm) => (
                        <td key={perm} className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-brand-500"
                            checked={state.permissions[role][perm]}
                            disabled={role === 'MASTER' && perm === 'configure'}
                            onChange={() => togglePermission(role, perm)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
