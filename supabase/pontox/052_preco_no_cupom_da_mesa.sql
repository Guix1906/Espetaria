-- 052 (30/12, pedido do dono, SÓ no Sanduba): o papel do pedido da mesa também é entregue ao cliente, então leva o preço
-- de cada item. Igual à 051, com unit_price. O programa de impressão antigo ignora o campo; o novo mostra os preços,
-- "ESTE PEDIDO" (o que foi lançado agora) e "TOTAL DA MESA". Pode rodar de novo.
CREATE OR REPLACE FUNCTION pontox.tab_ticket_items(p_tab uuid, p_new jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', oi.product_name, 'quantity', oi.quantity, 'unit_price', oi.unit_price, 'doneness', oi.doneness,
               'item_id', oi.id, 'notes', oi.notes)
               ORDER BY oi.created_at, oi.product_name), '[]'::jsonb)
      FROM orders o JOIN order_items oi ON oi.order_id = o.id
     WHERE o.tab_id = p_tab AND p_new ? o.id::TEXT AND oi.status <> 'CANCELLED';
$function$;
