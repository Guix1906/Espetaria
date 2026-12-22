import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { issuerStatus, type FiscalConfig, type IssuerStatus } from '../fiscal/fiscalNotes';

/** Frase de situação da chave da Notaas. */
export function issuerText(s: IssuerStatus | null): { ok: boolean; text: string } {
  if (!s) return { ok: false, text: 'Conferindo a chave da Notaas...' };
  if (s.demo) return { ok: false, text: 'Demonstração: nenhuma nota é enviada.' };
  if (!s.configured) return { ok: false, text: 'Falta cadastrar a chave da Notaas: abra o arquivo ATIVAR-NOTA-FISCAL-SANDUBA.bat no computador.' };
  if (s.valid === false) return { ok: false, text: 'A Notaas recusou a chave cadastrada. Rode de novo o ATIVAR-NOTA-FISCAL-SANDUBA.bat.' };
  if (s.valid !== true) return { ok: false, text: 'Não foi possível conferir a chave agora. Tente de novo.' };
  return { ok: true, text: 'Chave funcionando. O certificado é conferido na primeira nota de teste.' };
}

type Issuer = Pick<FiscalConfig, 'mode' | 'taxReviewed' | 'series' | 'deliveryWithoutCpf'>;

/** Ligação com a Notaas: chave, modo de teste e decisões do contador. O certificado e a senha vão direto no painel deles. */
export function FiscalIssuerCard({ issuer, canEdit, company, onChange }: { issuer: Issuer; canEdit: boolean; company: [string, string][]; onChange: (changes: Partial<Issuer>, message: string) => void }) {
  const [status, setStatus] = useState<IssuerStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [series, setSeries] = useState(issuer.series);
  useEffect(() => setSeries(issuer.series), [issuer.series]);
  useEffect(() => {
    let alive = true;
    setStatus(null);
    issuerStatus().then((s) => alive && setStatus(s)).catch(() => alive && setStatus({ configured: true, valid: null }));
    return () => { alive = false; };
  }, [attempt]);
  const { ok, text } = issuerText(status);
  const production = issuer.mode === 'PRODUCTION';

  return (
    <div className="space-y-5">
      <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md p-3 text-sm ${ok ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'}`} role="status">
        <span className="min-w-0 flex-1">{text}</span>
        <button type="button" className="btn-secondary min-h-[44px]" onClick={() => setAttempt((n) => n + 1)}><RefreshCw className="h-4 w-4" aria-hidden="true" />Conferir</button>
      </div>

      <section className="space-y-3 rounded-md border border-line p-4">
        <h3 className="text-base font-semibold text-ink">Certificado digital</h3>
        <p className="text-sm text-ink-secondary">O arquivo .pfx e a senha são enviados direto no painel da Notaas. Este sistema não recebe nem guarda nenhum dos dois.</p>
        <a className="btn-secondary min-h-[44px]" href="https://platform.notaas.com.br/dashboard" target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" />Abrir painel da Notaas</a>
        <details className="text-sm">
          <summary className="min-h-[44px] cursor-pointer py-2.5 font-semibold text-brand-700">Dados da empresa para copiar no cadastro</summary>
          <dl className="space-y-2">{company.map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-3"><dt className="text-ink-muted">{label}</dt><dd className="select-all font-medium text-ink">{value || 'não informado'}</dd></div>)}</dl>
        </details>
      </section>

      <fieldset disabled={!canEdit} className="space-y-4 rounded-md border border-line p-4">
        <legend className="px-1 text-base font-semibold text-ink">Como as notas saem</legend>
        {!canEdit && <p className="text-sm text-ink-muted">Só o proprietário muda estas opções.</p>}
        <label className="block text-sm font-medium text-ink-secondary">Série da NFC-e
          <input className="mt-1 h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base text-ink sm:text-sm" inputMode="numeric" maxLength={3} placeholder="Vazio: usa a série cadastrada na Notaas" value={series}
            onChange={(e) => setSeries(e.target.value.replace(/\D/g, ''))} onBlur={() => series !== issuer.series && onChange({ series }, 'Série salva.')} />
          <span className="mt-1 block text-xs text-ink-muted">Use uma série diferente da do sistema antigo, para não repetir números. Combine com o contador.</span>
        </label>
        <label className="flex min-h-[44px] items-start gap-3 text-sm text-ink">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={issuer.deliveryWithoutCpf === 'PRESENCIAL'} onChange={(e) => onChange({ deliveryWithoutCpf: e.target.checked ? 'PRESENCIAL' : 'BLOCK' }, 'Opção de entrega salva.')} />
          <span>Entrega sem CPF: emitir como venda no balcão<span className="block text-xs text-ink-muted">Desligado, a entrega só tem nota com o CPF do cliente. Pergunte ao contador antes de ligar.</span></span>
        </label>
        <label className="flex min-h-[44px] items-start gap-3 text-sm text-ink">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={issuer.taxReviewed} onChange={(e) => onChange({ taxReviewed: e.target.checked, ...(e.target.checked ? {} : { mode: 'TEST' as const }) }, 'Conferência salva.')} />
          <span>O contador conferiu os códigos de imposto<span className="block text-xs text-ink-muted">NCM, CFOP e CSOSN da etapa 2. Os que vêm preenchidos são só sugestões.</span></span>
        </label>
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 ${production ? 'border-emerald-300 bg-emerald-50' : 'border-line bg-surface-muted'}`}>
          <p className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{production ? 'Notas VALENDO' : 'Modo de teste'}<span className="block text-xs font-normal text-ink-muted">{production ? 'Cada nota tem valor fiscal.' : 'Deixe a Notaas em Homologação. As notas não têm valor fiscal.'}</span></p>
          <button type="button" className={`${production ? 'btn-secondary' : 'btn-primary'} min-h-[44px]`} disabled={!production && (!issuer.taxReviewed || !ok)}
            onClick={() => {
              if (!production && !window.confirm('Ligar as notas valendo? Mude também a Notaas para Produção. A partir daqui cada nota vai para a SEFAZ com valor fiscal.')) return;
              onChange({ mode: production ? 'TEST' : 'PRODUCTION' }, production ? 'Modo de teste ligado.' : 'Notas valendo.');
            }}>{production ? 'Voltar para teste' : 'Ligar notas valendo'}</button>
        </div>
      </fieldset>
    </div>
  );
}
