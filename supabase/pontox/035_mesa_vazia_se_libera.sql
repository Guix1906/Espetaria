-- Sanduba do Del (só schema pontox), 29/12, aprovado pelo dono: mesa aberta e sem pedido se libera sozinha em 30 min.
-- A função já existia, mas não havia tarefa automática chamando.
-- Diferença do Sanduba: "cancelar os pedidos e deixar a mesa aberta" (034). Por isso os 30 min contam da última
-- mudança nos itens, e não da abertura; senão a mesa fecharia logo depois do cancelamento.
CREATE OR REPLACE FUNCTION pontox.release_idle_empty_tabs(p_minutes INTEGER DEFAULT 30)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $function$
DECLARE
    v_tab tabs;
    v_count INT := 0;
BEGIN
    FOR v_tab IN
        SELECT t.* FROM tabs t
         WHERE t.status = 'OPEN'
           AND GREATEST(t.opened_at, (SELECT MAX(oi.updated_at) FROM orders o JOIN order_items oi ON oi.order_id = o.id
                                       WHERE o.tab_id = t.id)) < NOW() - make_interval(mins => p_minutes)
           AND NOT EXISTS (SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id = o.id
                            WHERE o.tab_id = t.id AND oi.status <> 'CANCELLED')
           AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.tab_id = t.id AND p.status = 'PAID')
         FOR UPDATE OF t SKIP LOCKED
    LOOP
        UPDATE tabs
           SET status = 'CANCELLED', subtotal = 0, service_fee = 0, discount = 0, total = 0,
               closed_at = NOW(), updated_by = 'sistema',
               notes = COALESCE(notes || ' · ', '') || 'Mesa liberada sozinha: ' || p_minutes || ' min sem pedido'
         WHERE id = v_tab.id;

        -- Só libera a mesa se ela não tiver outra comanda aberta
        UPDATE restaurant_tables SET status = 'LIVRE', updated_by = 'sistema'
         WHERE id = v_tab.table_id
           AND NOT EXISTS (SELECT 1 FROM tabs WHERE table_id = v_tab.table_id AND status = 'OPEN');

        INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
        VALUES (v_tab.shift_id, NULL, 'LIBERAR_MESA_VAZIA', 'tabs', v_tab.id::TEXT,
                jsonb_build_object('table_id', v_tab.table_id, 'reason', p_minutes || ' min sem pedido (automático)'));
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
END;
$function$;

SELECT cron.schedule('pontox-liberar-mesas-vazias', '* * * * *', 'SELECT pontox.release_idle_empty_tabs(30)');
SELECT 'MESAS_VAZIAS_035_OK' AS resultado;
