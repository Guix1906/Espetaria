import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

/**
 * A Edge Function manage-staff atende as duas lojas. Roda o código de verdade com um Supabase de mentira:
 * cada loja tem a sua lista de perfis e a trigger de auth.users só cria perfil na Sabor da Carne.
 */
type Row = Record<string, any>;
type Loja = { profiles: Row[]; audit_logs: Row[] };
const db: Record<'public' | 'pontox', Loja> = { public: { profiles: [], audit_logs: [] }, pontox: { profiles: [], audit_logs: [] } };
let users: Row[] = [];
let failInsert = false;
let handler: (req: Request) => Promise<Response>;

function createClient(_url: string, _key: string, options: any) {
  const schema = options.db.schema as keyof typeof db;
  const from = (table: 'profiles' | 'audit_logs') => {
    let op = 'select';
    let values: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    const run = () => {
      const rows = db[schema][table];
      if (op === 'insert') {
        if (table === 'profiles' && failInsert) return { data: null, error: new Error('falhou') };
        rows.push(values);
        return { data: [values], error: null };
      }
      const found = rows.filter((row) => filters.every((f) => f(row)));
      if (op === 'update') found.forEach((row) => Object.assign(row, values));
      if (op === 'delete') db[schema][table] = rows.filter((row) => !found.includes(row));
      return { data: found, error: null };
    };
    const query: any = {
      select: () => query, order: () => query, limit: () => query,
      insert: (v: Row) => { op = 'insert'; values = v; return query; },
      update: (v: Row) => { op = 'update'; values = v; return query; },
      delete: () => { op = 'delete'; return query; },
      eq: (k: string, v: unknown) => { filters.push((row) => row[k] === v); return query; },
      ilike: (k: string, v: string) => { filters.push((row) => String(row[k]).toLowerCase() === v.toLowerCase()); return query; },
      single: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (ok: any, bad: any) => Promise.resolve(run()).then(ok, bad),
    };
    return query;
  };
  return {
    from,
    auth: {
      getUser: async (token: string) => ({ data: { user: users.find((u) => u.id === token) ?? null }, error: null }),
      admin: {
        listUsers: async () => ({ data: { users }, error: null }),
        getUserById: async (id: string) => ({ data: { user: users.find((u) => u.id === id) ?? null } }),
        updateUserById: async () => ({ error: null }),
        deleteUser: async (id: string) => { users = users.filter((u) => u.id !== id); return { error: null }; },
        createUser: async (input: Row) => {
          if (users.some((u) => u.email === input.email)) return { data: {}, error: new Error('already registered') };
          const user = { id: `novo-${users.length}`, ...input };
          users.push(user);
          if (!input.user_metadata.sistema) db.public.profiles.push({ id: user.id, email: input.email, role: 'GARCOM', is_active: false });
          return { data: { user }, error: null };
        },
      },
    },
  };
}

const call = async (token: string, body: Row) => {
  const res = await handler(new Request('https://x.test', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const novo = { action: 'create', name: 'Ana', email: 'ana@loja.com', role: 'CAIXA', password: 'senha-teste-1' };

beforeAll(() => {
  const source = readFileSync('supabase/functions/manage-staff/index.ts', 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const Deno = { env: { get: () => 'x' }, serve: (h: typeof handler) => { handler = h; } };
  new Function('createClient', 'corsHeadersFor', 'Deno', code)(createClient, () => ({}), Deno);
});

beforeEach(() => {
  failInsert = false;
  users = [{ id: 'del', email: 'del@x.com' }, { id: 'sabor', email: 'sabor@x.com' }];
  db.public = { profiles: [{ id: 'sabor', name: 'Dono', email: 'sabor@x.com', role: 'MASTER', is_active: true }], audit_logs: [] };
  db.pontox = { profiles: [{ id: 'del', name: 'Del', email: 'del@x.com', role: 'MASTER', is_active: true }], audit_logs: [] };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('manage-staff: cada loja cuida só da própria equipe', () => {
  it('Sanduba: cria o colaborador ativo no Sanduba e nada na Sabor da Carne', async () => {
    const res = await call('del', { ...novo, loja: 'pontox' });
    expect(res.status).toBe(201);
    expect(db.pontox.profiles.find((p) => p.email === 'ana@loja.com')).toMatchObject({ role: 'CAIXA', is_active: true, name: 'Ana' });
    expect(db.public.profiles).toHaveLength(1);
    expect(users.find((u) => u.email === 'ana@loja.com')?.user_metadata).toEqual({ name: 'Ana', sistema: 'pontox' });
    expect(db.pontox.audit_logs).toHaveLength(1);
  });

  it('Sabor da Carne continua igual, sem mandar a loja', async () => {
    const res = await call('sabor', novo);
    expect(res.status).toBe(201);
    expect(db.public.profiles.find((p) => p.email === 'ana@loja.com')).toMatchObject({ role: 'CAIXA', is_active: true });
    expect(db.pontox.profiles).toHaveLength(1);
    expect(users.find((u) => u.email === 'ana@loja.com')?.user_metadata).toEqual({ name: 'Ana' });
  });

  it('Master de uma loja não mexe na outra', async () => {
    expect((await call('sabor', { action: 'list', loja: 'pontox' })).status).toBe(403);
    expect((await call('del', { action: 'list' })).status).toBe(403);
    expect((await call('del', { action: 'reset_password', id: 'sabor', password: 'senha-teste-1', loja: 'pontox' })).status).toBe(404);
    expect((await call('del', { action: 'delete', id: 'sabor', loja: 'pontox' })).status).toBe(404);
    expect((await call('del', { action: 'list', loja: 'auth' })).status).toBe(400);
  });

  it('se o perfil falhar, o login não fica solto', async () => {
    failInsert = true;
    expect((await call('del', { ...novo, loja: 'pontox' })).status).toBe(500);
    expect(users.some((u) => u.email === 'ana@loja.com')).toBe(false);
  });
});