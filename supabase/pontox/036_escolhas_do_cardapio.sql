-- Sanduba do Del (só schema pontox), 29/12, aprovado pelo dono ("Defeitos e ajustes" da análise do cardápio).
-- Só dados do cadastro: a linha "Carne:" ou "Arroz:" da descrição vira pergunta obrigatória no cardápio do cliente
-- (src/features/delivery/sanduba/itemRules.ts), e o combo pergunta o ponto da carne como o lanche avulso já pergunta.
BEGIN;
INSERT INTO pontox.audit_logs (action, entity_type, entity_id, old_data)
SELECT 'CARDAPIO_ANTES_DAS_ESCOLHAS', 'products', id::TEXT, jsonb_build_object('name', name, 'description', description, 'allows_doneness', allows_doneness)
  FROM pontox.products
 WHERE active AND name IN ('Tradicional', 'Combo Tradicional', 'Refeição de Picanha', 'Combo de Alcatra', 'Combo Costela', 'Combo Mega', 'Combo Picanha', 'Combo Super Cheddar', 'Combo Texas');

UPDATE pontox.products SET description = description || E'\nCarne: Gado, Frango'
 WHERE name = 'Tradicional' AND active AND description !~ '\nCarne:';

UPDATE pontox.products SET description = replace(description, E'\nBebida:', E'\nCarne: Gado, Frango\nBebida:')
 WHERE name = 'Combo Tradicional' AND active AND description !~ '\nCarne:';

UPDATE pontox.products SET description = replace(description, ' Arroz temperado, branco ou baião: escreva na observação.', E'\nArroz: Temperado, Branco, Baião')
 WHERE name = 'Refeição de Picanha' AND active;

UPDATE pontox.products SET allows_doneness = TRUE
 WHERE active AND name IN ('Combo de Alcatra', 'Combo Costela', 'Combo Mega', 'Combo Picanha', 'Combo Super Cheddar', 'Combo Texas', 'Combo Tradicional');
COMMIT;
SELECT name, allows_doneness, description FROM pontox.products
 WHERE active AND (name LIKE 'Combo %' OR name IN ('Tradicional', 'Refeição de Picanha')) ORDER BY name;
