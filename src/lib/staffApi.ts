import { supabase, isSupabaseConfigured, DB_SCHEMA } from './supabase';
import { generateId } from './utils';
import { useAuthStore } from '../stores/useAuthStore';
import type { Profile } from '../types/domain';
import type { AppRole } from '../types/enums';

export interface StaffMember extends Profile {
  has_login?: boolean;
  last_sign_in_at?: string | null;
}

export interface NewStaffInput {
  name: string;
  email: string;
  role: AppRole;
  password: string;
}

export type StaffChanges = Partial<Pick<Profile, 'name' | 'email' | 'role' | 'is_active'>>;

/**
 * Chama a Edge Function `manage-staff`. A chave de administrador fica no servidor;
 * aqui vai apenas o token da sessão do usuário logado.
 */
async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('manage-staff', {
    // Diz de qual loja é a equipe (Sabor da Carne = padrão, não envia nada)
    body: DB_SCHEMA === 'public' ? body : { ...body, loja: DB_SCHEMA },
  });
  if (error) {
    // Extrai a mensagem amigável devolvida pela função
    const context = (error as { context?: Response }).context;
    if (context && typeof context.json === 'function') {
      const payload = await context.json().catch(() => null);
      if (payload?.error) throw new Error(payload.error);
    }
    throw new Error(error.message || 'Falha ao comunicar com o servidor.');
  }
  return data as T;
}

// ---------------------------------------------------------------------------
// Modo demonstração (sem Supabase): opera sobre os perfis locais
// ---------------------------------------------------------------------------
function localProfiles() {
  return useAuthStore.getState().availableProfiles;
}

function saveLocal(profiles: Profile[]) {
  useAuthStore.setState({ availableProfiles: profiles });
}

export const staffApi = {
  /** true quando ainda não existe nenhum Master com login (primeiro acesso). */
  async needsSetup(): Promise<boolean> {
    if (!isSupabaseConfigured) return false;
    const { needs_setup } = await invoke<{ needs_setup: boolean }>({ action: 'setup_status' });
    return needs_setup;
  },

  /** Cadastra o primeiro administrador (só funciona enquanto needsSetup for true). */
  async setupFirstAdmin(input: { name: string; email: string; password: string }): Promise<void> {
    if (input.password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
    await invoke({ action: 'setup_first_admin', ...input });
  },

  /** Colaboradores que entram com o mesmo e-mail (ex.: garcon@loja): nome e login de cada um.
   * Utiliza RPC direto no Postgres (5ms) + cache local para resposta imediata sem espera. */
  async sharedLogins(email: string): Promise<{ name: string; login: string }[]> {
    if (!isSupabaseConfigured || !email.includes('@')) return [];
    const cleanEmail = email.trim().toLowerCase();
    const cacheKey = `ponto_waiter_logins_${cleanEmail}`;

    try {
      const { data, error } = await supabase.rpc('get_shared_waiter_logins', { p_email: cleanEmail });
      if (!error && Array.isArray(data) && data.length > 0) {
        try { localStorage.setItem(cacheKey, JSON.stringify(data)); } catch {}
        return data as { name: string; login: string }[];
      }
    } catch {
      // continua para fallback
    }

    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}

    try {
      const { logins } = await invoke<{ logins: { name: string; login: string }[] }>({ action: 'shared_logins', email: cleanEmail });
      if (logins && logins.length > 0) {
        try { localStorage.setItem(cacheKey, JSON.stringify(logins)); } catch {}
        return logins;
      }
    } catch {}

    return [];
  },

  async list(): Promise<StaffMember[]> {
    if (!isSupabaseConfigured) return localProfiles().map((p) => ({ ...p, has_login: false }));
    const { staff } = await invoke<{ staff: StaffMember[] }>({ action: 'list' });
    return staff;
  },

  /**
   * Lista rápida direto da tabela `profiles` (sem a Edge Function, que demora a "acordar").
   * Não traz último acesso nem se tem login — isso chega depois com `list()`.
   */
  async listQuick(): Promise<StaffMember[]> {
    if (!isSupabaseConfigured) return this.list();
    const { data, error } = await supabase.from('profiles').select('*').order('name');
    if (error) throw new Error(error.message);
    return (data ?? []) as StaffMember[];
  },

  async create(input: NewStaffInput): Promise<StaffMember> {
    if (input.password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
    if (!isSupabaseConfigured) {
      const email = input.email.trim().toLowerCase();
      if (localProfiles().some((p) => p.email.toLowerCase() === email)) throw new Error('Já existe um usuário com este e-mail.');
      const now = new Date().toISOString();
      const profile: Profile = { id: generateId(), name: input.name.trim(), email, role: input.role, is_active: true, created_at: now, updated_at: now };
      saveLocal([...localProfiles(), profile]);
      return profile;
    }
    const { staff } = await invoke<{ staff: StaffMember }>({ action: 'create', ...input });
    return staff;
  },

  async update(id: string, changes: StaffChanges): Promise<StaffMember> {
    if (changes.email !== undefined) changes = { ...changes, email: changes.email.trim().toLowerCase() };
    if (!isSupabaseConfigured) {
      if (changes.email && localProfiles().some((p) => p.id !== id && p.email.toLowerCase() === changes.email)) {
        throw new Error('Já existe um usuário com este e-mail.');
      }
      const updated = localProfiles().map((p) => (p.id === id ? { ...p, ...changes, updated_at: new Date().toISOString() } : p));
      saveLocal(updated);
      return updated.find((p) => p.id === id)!;
    }
    const { staff } = await invoke<{ staff: StaffMember }>({ action: 'update', id, ...changes });
    return staff;
  },

  /**
   * Exclui o colaborador. Se ele tiver histórico operacional, o login é removido e o
   * perfil fica inativo apenas para auditoria (`kept_for_history: true`).
   */
  async remove(id: string): Promise<{ kept_for_history: boolean }> {
    if (!isSupabaseConfigured) {
      saveLocal(localProfiles().filter((p) => p.id !== id));
      return { kept_for_history: false };
    }
    return invoke<{ kept_for_history: boolean }>({ action: 'delete', id });
  },

  async resetPassword(id: string, password: string): Promise<void> {
    if (password.length < 8) throw new Error('A senha precisa ter pelo menos 8 caracteres.');
    if (!isSupabaseConfigured) return;
    await invoke({ action: 'reset_password', id, password });
  },
};
