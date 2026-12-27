-- Sanduba do Del (só schema pontox), 27/12, pedido do dono: fileira "Mais pedidos" no cardápio digital.
-- Conta em quantos pedidos diferentes cada item entrou nos últimos 30 dias (mesa, consumo local, entrega e retirada).
-- Devolve só os ids, sem quantidade nem valor, porque o cardápio é público. Item com menos de 5 pedidos fica de fora.
BEGIN;
CREATE OR REPLACE FUNCTION pontox.get_menu_top_products()
RETURNS UUID[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pontox' AS $$
  SELECT COALESCE(array_agg(t.product_id ORDER BY t.pedidos DESC, t.product_id), '{}')
    FROM (
      SELECT v.product_id, COUNT(DISTINCT v.pedido) AS pedidos
        FROM (
          SELECT i.product_id, i.order_id AS pedido
            FROM order_items i JOIN orders o ON o.id = i.order_id
           WHERE i.status::TEXT <> 'CANCELLED' AND o.created_at > NOW() - INTERVAL '30 days'
          UNION ALL
          SELECT i.product_id, i.delivery_order_id
            FROM delivery_order_items i JOIN delivery_orders d ON d.id = i.delivery_order_id
           WHERE d.status::TEXT NOT IN ('CANCELLED', 'AWAITING_PAYMENT') AND d.created_at > NOW() - INTERVAL '30 days'
        ) v
        JOIN products p ON p.id = v.product_id AND p.active
       GROUP BY v.product_id
      HAVING COUNT(DISTINCT v.pedido) >= 5
       ORDER BY 2 DESC, 1
       LIMIT 30
    ) t;
$$;
REVOKE ALL ON FUNCTION pontox.get_menu_top_products() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pontox.get_menu_top_products() TO anon, authenticated;
COMMIT;
NOTIFY pgrst, 'reload schema';
SELECT 'MAIS_PEDIDOS_OK' AS resultado;
