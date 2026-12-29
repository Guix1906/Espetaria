-- SANDUBA DO DEL (so pontox), pedido do dono em 29/12: pagina do entregador mais completa.
-- driver_deliveries: mostra se e para cobrar, troco, itens da sacola e telefone (o cupom de papel ja traz tudo isso).
-- driver_day: o que este celular ja entregou no turno, para prestar contas, e quantas entregas a cozinha ainda prepara.
-- Tudo continua atras do link do motoboy (check_driver_link). Pode rodar de novo.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION pontox.driver_deliveries(p_token TEXT, p_device TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'id', o.id, 'order_number', o.order_number, 'status', o.status,
                   'customer', split_part(trim(o.customer_name), ' ', 1),
                   'street', o.address_street, 'number', o.address_number, 'neighborhood', o.address_neighborhood,
                   'complement', o.address_complement, 'reference', o.address_reference, 'notes', o.notes,
                   'dest_lat', c.dest_lat, 'dest_lng', c.dest_lng,
                   'state', CASE WHEN c.device = p_device OR c.state = 'DONE' THEN c.state ELSE 'NONE' END,
                   'mine', COALESCE(c.device = p_device, FALSE), 'seq', COALESCE(c.seq, 0),
                   -- Já vem marcado: pronto agora, ou mandado pela loja há pouco
                   'pick', o.status = 'READY' OR o.dispatched_at > NOW() - INTERVAL '30 minutes',
                   'other_driver', CASE WHEN c.device <> p_device AND c.state IN ('GOING', 'WAITING') THEN c.driver_name END,
                   'phone', o.phone, 'total', o.total, 'payment', o.payment_method, 'paid', o.paid_at IS NOT NULL, 'change_for', o.cash_change_for,
                   'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('q', i.quantity, 'n', i.product_name) ORDER BY i.product_name)
                                        FROM delivery_order_items i WHERE i.delivery_order_id = o.id), '[]'::JSONB))
               ORDER BY o.created_at)
          FROM delivery_orders o LEFT JOIN delivery_courier c ON c.order_id = o.id
         WHERE o.order_type = 'DELIVERY' AND o.status IN ('READY', 'OUT_FOR_DELIVERY') AND o.created_at > NOW() - INTERVAL '14 hours'
    ), '[]'::JSONB);
END $$;

CREATE OR REPLACE FUNCTION pontox.driver_day(p_token TEXT, p_device TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    RETURN jsonb_build_object(
        'preparing', (SELECT COUNT(*) FROM delivery_orders WHERE order_type = 'DELIVERY' AND status IN ('PENDING', 'CONFIRMED', 'PREPARING') AND created_at > NOW() - INTERVAL '14 hours'),
        'done', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'customer', split_part(trim(o.customer_name), ' ', 1),
                             'neighborhood', o.address_neighborhood, 'at', COALESCE(c.finished_at, o.delivered_at), 'total', o.total,
                             'payment', o.payment_method, 'online', o.pix_provider_id IS NOT NULL) ORDER BY COALESCE(c.finished_at, o.delivered_at) DESC)
              FROM delivery_courier c JOIN delivery_orders o ON o.id = c.order_id
             WHERE c.device = p_device AND o.status <> 'CANCELLED' AND (c.state = 'DONE' OR o.status = 'DELIVERED') AND o.created_at > NOW() - INTERVAL '14 hours'
        ), '[]'::JSONB));
END $$;
REVOKE ALL ON FUNCTION pontox.driver_day(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pontox.driver_day(TEXT, TEXT) TO anon, authenticated;

COMMIT;
