-- SANDUBA DO DEL (so pontox), pedido do dono em 29/12: o pedido aparece no celular do entregador assim que o cliente faz.
-- driver_day passa a trazer "coming" (em preparo, com endereco, cobranca, itens e telefone). Continua atras do link do motoboy.
-- Pedido esperando pagamento online so aparece depois de pago. Aplicada em 29/12; pode rodar de novo.
BEGIN;
SET LOCAL lock_timeout = '4s';
CREATE OR REPLACE FUNCTION pontox.driver_day(p_token TEXT, p_device TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
BEGIN
    PERFORM check_driver_link(p_token, p_device);
    RETURN jsonb_build_object(
        'preparing', (SELECT COUNT(*) FROM delivery_orders WHERE order_type = 'DELIVERY' AND status IN ('PENDING', 'CONFIRMED', 'PREPARING') AND created_at > NOW() - INTERVAL '14 hours'),
        -- 041: o pedido aparece para o entregador assim que o cliente faz (o que espera pagamento online só depois de pago)
        'coming', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', o.id, 'order_number', o.order_number, 'status', o.status, 'at', o.created_at,
                       'customer', split_part(trim(o.customer_name), ' ', 1),
                       'street', o.address_street, 'number', o.address_number, 'neighborhood', o.address_neighborhood,
                       'complement', o.address_complement, 'reference', o.address_reference, 'notes', o.notes,
                       'dest_lat', c.dest_lat, 'dest_lng', c.dest_lng, 'state', 'NONE', 'mine', FALSE, 'seq', 0, 'pick', FALSE, 'other_driver', NULL,
                       'phone', o.phone, 'total', o.total, 'payment', o.payment_method, 'paid', o.paid_at IS NOT NULL, 'change_for', o.cash_change_for,
                       'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('q', i.quantity, 'n', i.product_name) ORDER BY i.product_name)
                                            FROM delivery_order_items i WHERE i.delivery_order_id = o.id), '[]'::JSONB))
                   ORDER BY o.created_at)
              FROM delivery_orders o LEFT JOIN delivery_courier c ON c.order_id = o.id
             WHERE o.order_type = 'DELIVERY' AND o.status IN ('PENDING', 'CONFIRMED', 'PREPARING') AND o.created_at > NOW() - INTERVAL '14 hours'
        ), '[]'::JSONB),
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
