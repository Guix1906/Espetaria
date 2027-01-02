-- 062 (01/01, SÓ no Sanduba, pedido do dono): a Batata P acompanha hambúrguer, pizza, hot dog, esfirra ou outro prato; sozinha continua não saindo.
-- A regra é esta frase da descrição (src/lib/sideOnly.ts). Ela começa com "Só com hambúrguer" de propósito: página aberta antes da
-- publicação ainda reconhece a regra antiga. Publicar o site antes. Pode rodar de novo.
UPDATE pontox.products
   SET description = 'Porção pequena de batata frita. Só com hambúrguer, pizza ou outro prato.', updated_at = NOW()
 WHERE name = 'Batata P' AND active;
