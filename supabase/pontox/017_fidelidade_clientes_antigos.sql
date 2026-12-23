-- Sanduba do Del (só schema pontox), 23/12: marca como cliente antigo todo mundo que já comprou no Anota.
-- Regra: estar em loyalty_start = cliente antigo (metas de `returning_rewards`); fora dela = cliente novo
-- (metas de `rewards` no 1º cartão). Aqui entram os antigos que estavam com o cartão zerado.
-- Não muda o progresso nem os prêmios de quem já estava lá. Pode rodar de novo.
INSERT INTO pontox.loyalty_start (phone, name, done, rewards)
SELECT c.phone, NULLIF(trim(c.name), ''), 0, 0
  FROM pontox.customers c
 WHERE c.legacy_orders > 0 AND c.phone ~ '^\d{10,11}$'
ON CONFLICT (phone) DO NOTHING;

SELECT count(*) AS antigos, count(*) FILTER (WHERE done > 0) AS com_progresso, sum(done) AS pedidos, sum(rewards) AS premios
  FROM pontox.loyalty_start;
