import type { Product } from '../types/domain';
import { logger } from './logger';
import { useRemoteErrorStore } from './remote';
import { supabase, isSupabaseConfigured } from './supabase';

/** Colunas da tabela products (o restante é só da interface). */
const PRODUCT_COLUMNS = [
  'id', 'category_id', 'name', 'description', 'price', 'image_url', 'active', 'available', 'sector', 'type',
  'tracks_stock', 'is_cubas', 'portions_per_cuba', 'allows_doneness', 'allows_notes', 'display_order',
] as const;

function toRow(product: Partial<Product>) {
  return Object.fromEntries(
    Object.entries(product).filter(([key, value]) => (PRODUCT_COLUMNS as readonly string[]).includes(key) && value !== undefined)
  );
}

async function failed(action: string, message: string) {
  logger.error({ context: 'ProductSync', message: `Falha ao ${action} produto`, data: { message } });
  useRemoteErrorStore.setState({ lastError: `Produto não salvo no servidor (${action}): ${message}` });
  // Desfaz a alteração local recarregando o cardápio oficial
  const { syncService } = await import('./syncService');
  await syncService.hydrateAll();
}

/**
 * Limite de estoque baixo vai numa chamada separada: se a migração 00033 ainda não rodou,
 * só esse campo fica sem salvar e o resto do produto é gravado normalmente.
 */
async function saveLowStock(id: string, value: number | null | undefined) {
  if (value === undefined) return;
  const { error } = await supabase.rpc('update_product', { p_id: id, p_updates: { low_stock_threshold: value } });
  if (error) {
    logger.warn({ context: 'ProductSync', message: 'Limite de estoque baixo não salvo', data: { message: error.message } });
    useRemoteErrorStore.setState({ lastError: 'O limite de estoque baixo não foi salvo: falta rodar a migração 00033 no Supabase.' });
  }
}

/**
 * Grava no banco as mudanças do cadastro de produtos, para todos os aparelhos
 * (celulares dos garçons, caixa, cardápio digital) receberem o cardápio atualizado.
 * Sem Supabase (demonstração), não faz nada.
 */
export const productSync = {
  async insert(product: Product): Promise<boolean> {
    if (!isSupabaseConfigured) return true;
    const { error } = await supabase.rpc('create_product', {
      p_name: product.name,
      p_price: product.price,
      p_category_id: product.category_id,
      p_sector: product.sector ?? 'NONE',
      p_type: product.type ?? 'OUTROS',
      p_description: product.description ?? null,
      p_image_url: product.image_url ?? null,
      p_tracks_stock: product.tracks_stock ?? false,
      p_is_cubas: product.is_cubas ?? false,
      p_portions_per_cuba: product.portions_per_cuba ?? null,
      p_allows_doneness: product.allows_doneness ?? false,
      p_allows_notes: product.allows_notes ?? true,
      p_display_order: product.display_order ?? 0,
      // Mesmo ID do aparelho: edição logo após o cadastro e o Realtime acham o produto
      p_id: product.id,
    });
    if (error) { await failed('cadastrar', error.message); return false; }
    if (product.low_stock_threshold != null) await saveLowStock(product.id, product.low_stock_threshold);
    return true;
  },

  async update(id: string, updates: Partial<Product>): Promise<boolean> {
    if (!isSupabaseConfigured) return true;
    const row = toRow(updates);
    delete (row as Record<string, unknown>).id;
    if (Object.keys(row).length > 0) {
      const { error } = await supabase.rpc('update_product', { p_id: id, p_updates: row });
      if (error) { await failed('atualizar', error.message); return false; }
    }
    if ('low_stock_threshold' in updates) await saveLowStock(id, updates.low_stock_threshold ?? null);
    return true;
  },

  /** Produto já vendido não pode sumir do histórico: nesse caso ele é só desativado. */
  async remove(id: string): Promise<'deleted' | 'deactivated' | 'local'> {
    if (!isSupabaseConfigured) return 'local';
    const { error } = await supabase.rpc('deactivate_product', { p_id: id });
    if (!error) return 'deactivated';
    await failed('desativar', error.message);
    return 'deactivated';
  },
};

/**
 * Abertura do turno: diz de uma vez quais produtos não tem hoje e quais combos estão liberados.
 * É UMA gravação por grupo, em sequência. Um pedido por produto, todos juntos, travava o banco
 * (75 deadlocks em 26/12/2026) e ainda podia esgotar de novo um espeto lançado logo depois.
 */
export async function setOpeningAvailability(hiddenIds: string[], shownIds: string[]): Promise<boolean> {
  if (!isSupabaseConfigured) return true;
  const groups = [{ ids: hiddenIds, available: false }, { ids: shownIds, available: true }];
  for (const { ids, available } of groups) {
    if (ids.length === 0) continue;
    let message = '';
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
      const { error } = await supabase.from('products').update({ available }).in('id', ids);
      message = error ? error.message || 'erro' : '';
      if (!error) break;
    }
    if (message) {
      logger.error({ context: 'ProductSync', message: 'Falha ao gravar a disponibilidade da abertura do turno', data: { message } });
      useRemoteErrorStore.setState({ lastError: 'O turno abriu, mas a lista de produtos em falta não foi salva. Confira em Estoque.' });
      return false;
    }
  }
  return true;
}

/** Registra a quantidade inicial de um produto no turno ativo no Supabase (daily_prep_stock + stock_movements). */
export async function launchShiftStockRow(
  shiftId: string,
  product: Pick<Product, 'id' | 'is_cubas' | 'portions_per_cuba'>,
  quantity: number,
  userId: string,
  reason = 'Quantidade informada no cadastro de produtos',
): Promise<boolean> {
  if (!isSupabaseConfigured || quantity < 0) return true;
  const portions = product.portions_per_cuba || 1;
  const cubasCount = product.is_cubas ? Number((quantity / portions).toFixed(2)) : 0;
  const { error } = await supabase.from('daily_prep_stock').insert({
    shift_id: shiftId,
    product_id: product.id,
    cubas_count: cubasCount,
    portions_per_cuba: portions,
    initial_quantity: quantity,
    current_quantity: quantity,
    is_exhausted: quantity === 0,
    updated_by: userId,
  });
  if (error) {
    logger.warn({ context: 'ProductSync', message: 'Falha ao gravar estoque do turno no Supabase', data: { message: error.message } });
    return false;
  }
  await supabase.rpc('update_product', { p_id: product.id, p_updates: { available: quantity > 0 } });
  await supabase.from('stock_movements').insert({
    shift_id: shiftId,
    product_id: product.id,
    quantity,
    movement_type: 'AJUSTE',
    previous_balance: 0,
    new_balance: quantity,
    reason,
    user_id: userId,
  });
  return true;
}
