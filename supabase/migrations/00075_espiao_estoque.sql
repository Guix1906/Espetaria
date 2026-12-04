-- 00075 — "Espião" do estoque (pedido do dono, 04/12).
-- Grava em audit_logs (action ESPIAO_ESTOQUE) TODA mudança no estoque do turno, venha de onde vier
-- (abertura, venda, troca, cancelamento, bloqueio, ajuste, edição direta), com quem fez e o antes/depois.
-- Consulta pronta: SELECT * FROM espiao_estoque WHERE produto ILIKE '%picanha%' ORDER BY quando;

CREATE OR REPLACE FUNCTION espiao_estoque_trg() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row daily_prep_stock;
  v_name TEXT;
BEGIN
  v_row := COALESCE(NEW, OLD);
  IF TG_OP = 'UPDATE'
     AND NEW.initial_quantity IS NOT DISTINCT FROM OLD.initial_quantity
     AND NEW.current_quantity IS NOT DISTINCT FROM OLD.current_quantity
     AND NEW.is_exhausted IS NOT DISTINCT FROM OLD.is_exhausted
     AND NEW.adjusted_quantity IS NOT DISTINCT FROM OLD.adjusted_quantity
     AND NEW.discarded_quantity IS NOT DISTINCT FROM OLD.discarded_quantity THEN
    RETURN NEW;
  END IF;
  SELECT name INTO v_name FROM products WHERE id = v_row.product_id;
  INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, old_data, new_data)
  VALUES (
    v_row.shift_id, auth.uid(), 'ESPIAO_ESTOQUE', 'daily_prep_stock', v_row.product_id::TEXT,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE jsonb_build_object(
      'inicial', OLD.initial_quantity, 'saldo', OLD.current_quantity, 'esgotado', OLD.is_exhausted,
      'ajustado', OLD.adjusted_quantity, 'perdido', OLD.discarded_quantity) END,
    CASE WHEN TG_OP = 'DELETE' THEN jsonb_build_object('operacao', 'APAGADO', 'produto', v_name) ELSE jsonb_build_object(
      'operacao', TG_OP, 'produto', v_name,
      'inicial', NEW.initial_quantity, 'saldo', NEW.current_quantity, 'esgotado', NEW.is_exhausted,
      'ajustado', NEW.adjusted_quantity, 'perdido', NEW.discarded_quantity,
      'motivo', NEW.exhaust_reason, -- quem gravou pelo app: só vale se a própria mudança trocou o updated_by (senão é de antes)
      'quem_app', CASE WHEN TG_OP = 'INSERT' OR NEW.updated_by IS DISTINCT FROM OLD.updated_by THEN NEW.updated_by END) END
  );
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_espiao_estoque ON daily_prep_stock;
CREATE TRIGGER trg_espiao_estoque
AFTER INSERT OR UPDATE OR DELETE ON daily_prep_stock
FOR EACH ROW EXECUTE FUNCTION espiao_estoque_trg();

-- Linha do tempo legível: movimentos (venda/troca/cancelamento/abertura) + mudanças diretas do espião
CREATE OR REPLACE VIEW espiao_estoque AS
SELECT m.created_at AS quando, s.name AS turno, p.name AS produto, m.movement_type::TEXT AS tipo,
       m.quantity AS qtd, m.previous_balance AS antes, m.new_balance AS depois, m.reason AS motivo,
       pr.name AS quem,
       COALESCE('Mesa ' || rt.number, 'Delivery #' || d.order_number) AS onde
  FROM stock_movements m
  JOIN products p ON p.id = m.product_id
  LEFT JOIN shifts s ON s.id = m.shift_id
  LEFT JOIN profiles pr ON pr.id = m.user_id
  LEFT JOIN orders o ON o.id = m.order_id
  LEFT JOIN tabs t ON t.id = o.tab_id
  LEFT JOIN restaurant_tables rt ON rt.id = t.table_id
  LEFT JOIN delivery_orders d ON d.id = m.order_id
UNION ALL
SELECT a.created_at, s.name, a.new_data->>'produto', 'ESPIAO_' || COALESCE(a.new_data->>'operacao', 'UPDATE'),
       NULL, (a.old_data->>'saldo')::INT, (a.new_data->>'saldo')::INT,
       concat_ws(' · ',
         CASE WHEN (a.old_data->>'esgotado') IS DISTINCT FROM (a.new_data->>'esgotado')
              THEN CASE WHEN (a.new_data->>'esgotado')::BOOLEAN THEN 'ESGOTOU' ELSE 'LIBERADO' END END,
         CASE WHEN (a.old_data->>'inicial') IS DISTINCT FROM (a.new_data->>'inicial')
              THEN 'inicial ' || COALESCE(a.old_data->>'inicial', '-') || ' → ' || (a.new_data->>'inicial') END,
         a.new_data->>'motivo'),
       pr.name, NULL
  FROM audit_logs a
  LEFT JOIN shifts s ON s.id = a.shift_id
  LEFT JOIN profiles pr ON pr.id = COALESCE(a.user_id, CASE WHEN a.new_data->>'quem_app' ~* '^[0-9a-f-]{36}$' THEN (a.new_data->>'quem_app')::UUID END)
 WHERE a.action = 'ESPIAO_ESTOQUE';

REVOKE ALL ON espiao_estoque FROM anon, authenticated;
