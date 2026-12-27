-- Sanduba do Del (só schema pontox), 27/12, pedido do dono: relatório de pedidos com a ORIGEM de cada venda.
-- Mesa e consumo no local já guardam (orders.source e quem lançou). Entrega e retirada não diziam se vieram do cardápio
-- ou do painel: a coluna se preenche sozinha na criação, pela mesma marca que place_staff_order já usa.
BEGIN;
ALTER TABLE pontox.delivery_orders ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'CARDAPIO';
ALTER TABLE pontox.delivery_orders ALTER COLUMN source SET DEFAULT (CASE WHEN pontox.is_staff_order() THEN 'PAINEL' ELSE 'CARDAPIO' END);
COMMIT;
NOTIFY pgrst, 'reload schema';
SELECT 'ORIGEM_DO_PEDIDO_OK' AS resultado;
