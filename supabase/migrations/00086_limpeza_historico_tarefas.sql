-- 00086 (31/12/2026, aprovado pelo dono): o histórico das tarefas automáticas (pg_cron) crescia ~1 MB por dia
-- e já era metade do banco. Fica só a última semana, limpa todo dia às 4h20. Não mexe em nada das lojas.
SELECT cron.schedule('limpeza-historico-tarefas', '20 7 * * *',
  $$DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days'$$);
