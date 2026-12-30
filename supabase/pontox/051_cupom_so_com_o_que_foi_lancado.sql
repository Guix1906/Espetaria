-- 051 (30/12, pedido do dono, SÓ no Sanduba): cada lançamento na mesa imprime SÓ o que foi lançado agora.
-- Substitui a regra da 031, que reimprimia a mesa inteira com "JÁ PEDIDO ANTES" e confundia a cozinha.
--  * Vale para mesa, QR da mesa e consumo no local. O "VALOR TOTAL" continua sendo o da mesa toda (with_tab_total).
--  * 2ª via da mesa (reprint_table_production) manda todos os pedidos: continua saindo completa.
--  * Dois envios com a impressora parada continuam juntos em um papel, com os itens dos dois.
-- Aplicada em 30/12. Pode rodar de novo.
CREATE OR REPLACE FUNCTION pontox.tab_ticket_items(p_tab uuid, p_new jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'name', oi.product_name, 'quantity', oi.quantity, 'doneness', oi.doneness, 'item_id', oi.id, 'notes', oi.notes)
               ORDER BY oi.created_at, oi.product_name), '[]'::jsonb)
      FROM orders o JOIN order_items oi ON oi.order_id = o.id
     WHERE o.tab_id = p_tab AND p_new ? o.id::TEXT AND oi.status <> 'CANCELLED';
$function$;
