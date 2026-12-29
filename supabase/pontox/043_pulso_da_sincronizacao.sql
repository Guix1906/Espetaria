-- 043 (29/12, pedido do dono: os pedidos têm que chegar rápido e sem travar; SÓ no Sanduba).
-- Uma consulta só, de ~2 ms, a cada 5 s por aparelho, no lugar de umas 9 repetidas. Devolve "quantidade:soma das versões" de cada
-- coisa; o aparelho compara com o que tem na tela (localPulse em syncService.ts) e só busca de verdade se perdeu algum aviso.
CREATE OR REPLACE FUNCTION pontox.sync_pulse()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_shift UUID;
BEGIN
    IF current_user_role() IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Faça login novamente.' USING ERRCODE = '42501'; END IF;
    SELECT id INTO v_shift FROM shifts WHERE status = 'ABERTO' ORDER BY opened_at DESC LIMIT 1;
    RETURN jsonb_build_object(
        'shift', v_shift,
        'tables', (SELECT count(*) || ':' || COALESCE(sum(version), 0) FROM restaurant_tables WHERE active),
        'tabs', (SELECT count(*) || ':' || COALESCE(sum(version), 0) FROM tabs WHERE status = 'OPEN'),
        'orders', (SELECT count(*) || ':' || COALESCE(sum(o.version), 0) FROM tabs t JOIN orders o ON o.tab_id = t.id WHERE t.status = 'OPEN'),
        'items', (SELECT count(*) || ':' || COALESCE(sum(i.version), 0) FROM tabs t JOIN orders o ON o.tab_id = t.id JOIN order_items i ON i.order_id = o.id WHERE t.status = 'OPEN'),
        'payments', (SELECT count(*) || ':' || COALESCE(round(sum(p.amount) * 100), 0) FROM tabs t JOIN payments p ON p.tab_id = t.id AND p.status = 'PAID' WHERE t.status = 'OPEN'),
        'delivery', (SELECT count(*) || ':' || COALESCE(sum(version), 0) FROM delivery_orders WHERE created_at > now() - interval '18 hours'),
        'stock', (SELECT count(*) FILTER (WHERE active) || ':' || count(*) FILTER (WHERE available) || ':' || COALESCE(max(updated_at)::TEXT, '') FROM products)
                 || '|' || COALESCE((SELECT max(updated_at)::TEXT FROM daily_prep_stock WHERE shift_id = v_shift), ''));
END;
$function$;
REVOKE ALL ON FUNCTION pontox.sync_pulse() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.sync_pulse() TO authenticated;
