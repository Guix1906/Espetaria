-- Sabor da Carne (schema public), 29/12, aprovado pelo dono: brecha achada na auditoria.
-- O login de garçom podia mudar o preço de um item recém-lançado gravando direto na tabela, por fora da tela.
-- O sistema só grava itens pelas funções (SECURITY DEFINER), então ninguém da equipe precisa gravar direto.
-- Igual ao item 1 da pontox/027 do Sanduba. Lançar, marcar pronto e cancelar continuam iguais (ensaiado).
BEGIN;
DROP POLICY IF EXISTS "Staff can update order items" ON public.order_items;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.order_items FROM anon, authenticated;
COMMIT;
SELECT 'PRECO_00083_OK' AS resultado;
