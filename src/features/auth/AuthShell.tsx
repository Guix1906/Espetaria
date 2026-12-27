import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Eye, EyeOff, ShieldCheck, UserRound } from 'lucide-react';
import { PontoLogo, PontoSymbol } from '../../components/layout/BrandMark';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { BRAND } from '../../lib/brand';

const FrameContext = createContext<{ slot: HTMLElement | null; use: () => () => void } | null>(null);

/**
 * Guarda UMA moldura para as telas de entrada: ao trocar entre Proprietário e Garçom só o formulário muda.
 * Antes cada aba criava a sua, a logo era desenhada de novo e a tela piscava no iPhone (23/12).
 */
export function AuthFrameHost({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [users, setUsers] = useState(0);
  const use = useCallback(() => { setUsers((n) => n + 1); return () => setUsers((n) => n - 1); }, []);
  const value = useMemo(() => ({ slot, use }), [slot, use]);
  return (
    <FrameContext.Provider value={value}>
      {users > 0 && <AuthFrame><div ref={setSlot} /></AuthFrame>}
      {children}
    </FrameContext.Provider>
  );
}

/** Tela de entrada: usa a moldura compartilhada; fora do AuthFrameHost, desenha a própria. */
export function AuthShell({ children }: { children: ReactNode }) {
  const host = useContext(FrameContext);
  const use = host?.use;
  useLayoutEffect(() => use?.(), [use]);
  if (!host) return <AuthFrame>{children}</AuthFrame>;
  return host.slot ? createPortal(children, host.slot) : null;
}

/**
 * Moldura das telas de acesso (layout "2d" da marca Ponto):
 * painel terracota com logo e slogan à esquerda, formulário à direita.
 * No celular o painel vira uma faixa fina só com o logo, para o formulário
 * caber na tela mesmo com o teclado aberto.
 */
function AuthFrame({ children }: { children: ReactNode }) {
  // Nome da loja vem de restaurant_settings (sem valor fixo no código)
  const storeLabel = useSettingsStore((s) => s.settings.name);
  if (BRAND.wideLogo) {
    // Restaurante com marca própria: vitrine grafite carvão + branco minimalista com a logomarca em destaque absoluto
    return (
      <div className="flex min-h-[100dvh] w-full flex-col bg-white lg:flex-row">
        <aside
          className="relative flex shrink-0 flex-col items-center justify-center gap-4 overflow-hidden bg-[radial-gradient(circle_at_50%_46%,#242426_0%,#141414_48%,#0D0D0D_84%,#070707_100%)] px-6 pb-8 text-canvas lg:w-[54%] lg:gap-7 lg:p-16"
          style={{ paddingTop: 'max(2rem, env(safe-area-inset-top))' }}
        >
          {/* Halo suave branco/prata exatamente atrás do brasão */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[300px] w-[300px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.14)_0%,rgba(255,255,255,0.04)_42%,rgba(0,0,0,0)_72%)] sm:h-[360px] sm:w-[360px] lg:h-[620px] lg:w-[620px]"
          />
          {/* Anéis finos neutros emoldurando a marca */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[270px] w-[270px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/10 sm:h-[330px] sm:w-[330px] lg:h-[560px] lg:w-[560px]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none hidden lg:block absolute left-1/2 top-1/2 h-[660px] w-[660px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.06]"
          />
          {/* Logomarca principal */}
          <div className="relative flex flex-col items-center">
            <img
              src={BRAND.wideLogo}
              alt={BRAND.name}
              width={800}
              height={800}
              // Trocar de aba remonta a moldura: sem isto a logo some por um instante no iPhone
              decoding="sync"
              className="relative h-auto w-[216px] max-w-full object-contain drop-shadow-[0_22px_48px_rgba(0,0,0,0.68)] sm:w-[270px] lg:w-[440px] xl:w-[490px]"
            />
          </div>
          <div className="relative hidden flex-col items-center gap-3 lg:flex">
            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="h-px w-12 bg-gradient-to-r from-transparent to-white/45" />
              <span className="h-1.5 w-1.5 rotate-45 bg-white/60" />
              <span className="h-px w-12 bg-gradient-to-l from-transparent to-white/45" />
            </div>
            <p className="text-center text-[13px] font-medium uppercase tracking-[0.22em] text-zinc-300/80">
              Salão, cozinha e delivery
            </p>
          </div>
        </aside>
        <main className="relative flex flex-1 flex-col justify-start bg-white px-5 py-8 sm:px-12 sm:py-10 lg:justify-center lg:px-14 xl:px-20">
          <div className="mx-auto w-full max-w-[400px] lg:rounded-2xl lg:border lg:border-line lg:bg-white lg:p-9 lg:shadow-[0_24px_60px_-28px_rgba(62,15,18,0.16)]">
            {children}
          </div>
        </main>
      </div>
    );
  }
  return (
    <div className="flex min-h-[100dvh] items-stretch justify-center bg-surface-muted lg:items-center lg:p-10">
      <div className="flex w-full flex-col overflow-hidden bg-white lg:min-h-[600px] lg:max-w-[1040px] lg:flex-row lg:rounded-[20px] lg:shadow-[0_30px_80px_-30px_rgba(43,33,28,0.35)]">
        <aside className={`relative flex shrink-0 flex-col justify-end gap-3 overflow-hidden ${BRAND.wideLogo ? 'bg-[radial-gradient(120%_80%_at_20%_15%,#2a2224_0%,#141012_55%,#0b0909_100%)]' : 'bg-brand-500'} px-5 py-4 text-canvas lg:w-[44%] lg:gap-4 lg:p-12`} style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
          {/* Alvo da marca em grande escala, como textura do painel */}
          <PontoSymbol className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 opacity-[0.1] lg:-right-32 lg:-top-20 lg:h-[560px] lg:w-[560px] lg:opacity-[0.09]" color={BRAND.wideLogo ? '#D7141E' : '#F5EFE6'} />
          {BRAND.wideLogo ? (
            // Logo do restaurante em destaque (arquivo original, letras claras sobre o vermelho)
            <img src={BRAND.wideLogo} alt={BRAND.name} width={1680} height={600} className="relative w-[200px] self-start lg:absolute lg:left-10 lg:right-10 lg:top-12 lg:w-auto lg:max-w-[calc(100%-5rem)] lg:top-14" />
          ) : (
            <span className="relative hidden text-sm text-white/70 lg:absolute lg:left-12 lg:top-12 lg:block">{storeLabel}</span>
          )}
          <div className="relative">
            <span className="lg:hidden"><PontoLogo size={30} inverted /></span>
            <span className="hidden lg:inline"><PontoLogo size={64} inverted /></span>
          </div>
          <p className="relative hidden max-w-xs text-xl leading-snug text-white/90 lg:block">Seu restaurante sempre no ponto.</p>
          <div className="relative mt-2 hidden h-px w-16 bg-canvas/40 lg:block" aria-hidden="true" />
          <p className="relative hidden text-sm text-white/70 lg:block">Salão, churrasqueira, cozinha e delivery em um só lugar.</p>
        </aside>
        <main className="flex flex-1 flex-col justify-start bg-white px-5 py-6 sm:px-12 sm:py-10 lg:justify-center lg:px-[72px]">
          <div className="mx-auto w-full max-w-sm">{children}</div>
        </main>
      </div>
    </div>
  );
}

/**
 * Abas Proprietário / Garçom. As duas telas usam a mesma moldura,
 * então trocar de aba só troca o formulário.
 */
export function AccessTabs({ active }: { active: 'owner' | 'waiter' }) {
  const base = 'flex h-11 items-center justify-center gap-2 rounded-[8px] text-sm font-medium transition-colors';
  const on = `${base} bg-white text-ink shadow-[0_1px_2px_rgba(43,33,28,0.08)]`;
  const off = `${base} text-ink-muted hover:text-ink`;
  return (
    <div role="tablist" aria-label="Tipo de acesso" className="grid grid-cols-2 gap-1 rounded-[10px] bg-canvas p-1">
      <a role="tab" aria-selected={active === 'owner'} href="#/" className={active === 'owner' ? on : off}><ShieldCheck className={`h-4 w-4 ${active === 'owner' ? 'text-brand-500' : ''}`} aria-hidden="true" />Proprietário</a>
      <a role="tab" aria-selected={active === 'waiter'} href="#/garcom" className={active === 'waiter' ? on : off}><UserRound className={`h-4 w-4 ${active === 'waiter' ? 'text-brand-500' : ''}`} aria-hidden="true" />Garçom</a>
    </div>
  );
}

/** Senha com botão de mostrar/ocultar. */
export function PasswordField({ id, value, onChange, autoComplete = 'current-password', minLength }: { id: string; value: string; onChange: (value: string) => void; autoComplete?: string; minLength?: number }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input id={id} className={`${authInput} pr-12 ${visible ? '' : 'tracking-[0.08em]'}`} type={visible ? 'text' : 'password'} autoComplete={autoComplete} minLength={minLength} required value={value} onChange={(event) => onChange(event.target.value)} />
      <button type="button" onClick={() => setVisible((v) => !v)} className="absolute right-1 top-[calc(50%+3px)] flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-[8px] text-ink-muted hover:text-ink" aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={visible}>
        {visible ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
      </button>
    </div>
  );
}

/** Ajuda para quem esqueceu a senha (as contas são criadas pela gerência). */
export function ForgotPassword() {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-sm">
      <button type="button" className="!min-h-0 !min-w-0 text-brand-700 underline-offset-2 hover:underline" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Esqueci minha senha</button>
      {open && <p className="mt-2 rounded-[10px] bg-canvas px-3.5 py-3 text-ink-muted">Peça ao gerente ou ao proprietário para definir uma nova senha em <strong className="font-medium text-ink">Equipe → Editar</strong>.</p>}
    </div>
  );
}

const EMAIL_KEY = 'ponto_ultimo_email';
/** E-mail lembrado neste aparelho (só conveniência; falha silenciosa sem armazenamento). */
export function rememberedEmail(kind: 'owner' | 'waiter' | 'waiter-login'): string {
  try { return localStorage.getItem(`${EMAIL_KEY}_${kind}`) ?? ''; } catch { return ''; }
}
export function rememberEmail(kind: 'owner' | 'waiter' | 'waiter-login', email: string) {
  try { localStorage.setItem(`${EMAIL_KEY}_${kind}`, email.trim()); } catch { /* sem armazenamento */ }
}

/** Mensagens técnicas do login em português claro. */
export function friendlyAuthError(failure: unknown, fallback = 'Não foi possível entrar.'): string {
  const message = failure instanceof Error ? failure.message : '';
  const m = message.toLowerCase();
  if (m.includes('invalid login') || m.includes('invalid credentials') || m.includes('invalid_grant')) return 'E-mail ou senha incorretos.';
  if (m.includes('email not confirmed')) return 'Este e-mail ainda não foi confirmado. Fale com a gerência.';
  if (m.includes('failed to fetch') || m.includes('network') || m.includes('load failed')) return 'Sem conexão com a internet. Verifique o Wi-Fi e tente de novo.';
  if (m.includes('too many') || m.includes('rate limit')) return 'Muitas tentativas. Aguarde um minuto e tente de novo.';
  if (m.includes('banned') || m.includes('disabled') || m.includes('inativ')) return 'Este acesso está desativado. Fale com a gerência.';
  return message || fallback;
}

/** Campo no estilo da marca: rótulo discreto, borda clara, foco na cor da marca. */
export const authInput =
  'mt-1.5 h-12 w-full rounded-[10px] border border-line bg-white px-3.5 text-base text-ink outline-none transition-[border-color,box-shadow] focus:border-brand-500 focus:shadow-[0_0_0_1px_rgb(var(--color-brand-500))]';
export const authLabel = 'text-sm text-ink-muted';
export const authButton =
  'flex h-[52px] w-full items-center justify-center rounded-[10px] bg-ink text-[17px] font-medium text-canvas transition-colors hover:bg-brand-500 disabled:opacity-60';
export const authError = 'rounded-[10px] bg-[#F8ECEC] px-3.5 py-3 text-sm text-[#9B2C2C]';
