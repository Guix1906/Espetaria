-- 054 (30/12, SÓ no Sanduba): "Reenviar" um papel da mesa copiava o papel antigo, com o total daquela hora, itens já
-- cancelados e, nos papéis de antes da 052, sem preço. Agora sai com os itens e o total de agora. Pode rodar de novo.
CREATE OR REPLACE FUNCTION pontox.reprint_print_job(p_job_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pontox', 'extensions'
AS $function$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE', 'CAIXA', 'GARCOM', 'CHURRASQUEIRA', 'COZINHA', 'BAR']::app_role[]);
    v_job print_queue;
    v_tab UUID;
    v_items JSONB;
BEGIN
    SELECT * INTO v_job FROM print_queue WHERE id = p_job_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cupom não encontrado.'; END IF;

    IF v_job.kind = 'ORDER' AND v_job.origin = 'SALAO' THEN
        -- O papel é de um pedido ou, na 2ª via, da mesa inteira
        v_tab := COALESCE((SELECT tab_id FROM orders WHERE id = v_job.order_id), (SELECT id FROM tabs WHERE id = v_job.order_id));
        IF v_tab IS NOT NULL THEN
            SELECT jsonb_agg(CASE WHEN oi.id IS NULL THEN i.item
                                  ELSE i.item || jsonb_build_object('quantity', oi.quantity, 'unit_price', oi.unit_price) END ORDER BY i.ord)
              INTO v_items
              FROM jsonb_array_elements(v_job.items) WITH ORDINALITY AS i(item, ord)
              LEFT JOIN order_items oi ON oi.id = (i.item->>'item_id')::UUID
             WHERE oi.id IS NULL OR oi.status <> 'CANCELLED';
            IF v_items IS NULL THEN RAISE EXCEPTION 'Os itens deste papel foram cancelados.'; END IF;
            v_job.items := v_items;
            IF COALESCE(v_job.table_number, 900) >= 900 THEN
                v_job.customer_name := with_tab_total(split_part(v_job.customer_name, E'\nVALOR TOTAL', 1), v_tab);
            ELSE
                v_job.payload := v_job.payload || jsonb_build_object('waiter', with_tab_total(split_part(v_job.payload->>'waiter', E'\nVALOR TOTAL', 1), v_tab));
            END IF;
        END IF;
    END IF;

    RETURN enqueue_print(v_job.kind, v_job.order_id, v_job.order_number, v_job.sector, v_job.origin,
                         v_job.table_number, v_job.customer_name, v_job.items, v_job.payload,
                         v_job.idempotency_key || '-REP-' || extract(epoch FROM clock_timestamp())::BIGINT,
                         true, COALESCE(NULLIF(TRIM(p_reason), ''), 'Reimpressão solicitada'));
END;
$function$;
