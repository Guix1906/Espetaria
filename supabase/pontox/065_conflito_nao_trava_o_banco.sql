-- Sanduba do Del (02/01/2027): conflito de versão do item não trava mais o banco.
-- O código 40001 quer dizer "falha de serialização": o PostgREST repete a transação sozinho, SEM LIMITE. Como a versão nunca
-- volta a bater, cada conflito prendia uma conexão para sempre; em 02/01 todas estavam presas e as duas lojas pararam.
-- PT409 = resposta HTTP 409 (conflito), sem repetição. NUNCA usar 40001 (nem 40P01) em RAISE EXCEPTION.
DO $fix$
DECLARE
    v_def TEXT := pg_get_functiondef('pontox.update_order_item_status(uuid, pontox.order_item_status, integer)'::regprocedure);
BEGIN
    IF v_def NOT LIKE '%''40001''%' THEN
        RAISE NOTICE 'Já corrigida.';
        RETURN;
    END IF;
    EXECUTE replace(v_def, '''40001''', '''PT409''');
END
$fix$;
