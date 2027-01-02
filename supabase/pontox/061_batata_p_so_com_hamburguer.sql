-- 061 (01/01, SÓ no Sanduba, pedido do dono): a Batata P volta a vender, mas só junto com hambúrguer.
-- A regra é a frase "Só com hambúrguer." na descrição (src/lib/burgerOnly.ts); o robô do WhatsApp lê a mesma descrição.
-- Publicar o site ANTES de rodar, senão ela fica à venda sozinha. Pode rodar de novo.
UPDATE pontox.products
   SET available = TRUE, description = 'Porção pequena de batata frita. Só com hambúrguer.', updated_at = NOW()
 WHERE name = 'Batata P' AND active;
