-- Acesso restrito do programa de impressão do Sanduba do Del (só schema pontox; 21/12).
-- O usuário tem app_metadata.role = 'printer_pontox' (criado pela API de administração, com
-- user_metadata.sistema = 'pontox'). Papel diferente do 'printer' da Sabor da Carne: um não alcança o outro.

create or replace function pontox.is_printer()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'printer_pontox'
$$;

-- Leitura: só o necessário para imprimir (inclusive Realtime da fila)
drop policy if exists printer_read_queue on pontox.print_queue;
create policy printer_read_queue on pontox.print_queue
  for select to authenticated using (pontox.is_printer());

drop policy if exists printer_read_settings on pontox.restaurant_settings;
create policy printer_read_settings on pontox.restaurant_settings
  for select to authenticated using (pontox.is_printer());

drop policy if exists printer_read_delivery on pontox.delivery_orders;
create policy printer_read_delivery on pontox.delivery_orders
  for select to authenticated using (pontox.is_printer());

drop policy if exists printer_read_delivery_items on pontox.delivery_order_items;
create policy printer_read_delivery_items on pontox.delivery_order_items
  for select to authenticated using (pontox.is_printer());

-- RPCs da fila: recusam qualquer usuário que não seja a impressora do Sanduba
create or replace function pontox.printer_claim_print_jobs(p_worker text, p_limit int)
returns jsonb language plpgsql security definer set search_path = pontox, extensions as $$
declare result jsonb;
begin
  if not pontox.is_printer() then raise exception 'acesso negado'; end if;
  select coalesce(jsonb_agg(to_jsonb(j)), '[]'::jsonb) into result
    from pontox.claim_print_jobs(p_worker => p_worker, p_limit => p_limit) j;
  return result;
end $$;

create or replace function pontox.printer_complete_print_job(p_job_id uuid, p_success boolean, p_error text, p_printer text)
returns void language plpgsql security definer set search_path = pontox, extensions as $$
begin
  if not pontox.is_printer() then raise exception 'acesso negado'; end if;
  perform pontox.complete_print_job(p_job_id => p_job_id, p_success => p_success, p_error => p_error, p_printer => p_printer);
end $$;

create or replace function pontox.printer_requeue_print_job(p_job_id uuid, p_error text)
returns void language plpgsql security definer set search_path = pontox, extensions as $$
begin
  if not pontox.is_printer() then raise exception 'acesso negado'; end if;
  perform pontox.requeue_print_job(p_job_id => p_job_id, p_error => p_error);
end $$;

revoke all on function pontox.printer_claim_print_jobs(text, int) from public, anon;
revoke all on function pontox.printer_complete_print_job(uuid, boolean, text, text) from public, anon;
revoke all on function pontox.printer_requeue_print_job(uuid, text) from public, anon;
grant execute on function pontox.is_printer() to authenticated;
grant execute on function pontox.printer_claim_print_jobs(text, int) to authenticated;
grant execute on function pontox.printer_complete_print_job(uuid, boolean, text, text) to authenticated;
grant execute on function pontox.printer_requeue_print_job(uuid, text) to authenticated;
