-- Sanduba do Del (só schema pontox): fecha as brechas achadas na auditoria de 28/12, aprovado pelo dono.

-- 1) Preço: o login de garçom podia mudar unit_price direto na tabela (R$ 70,00 virou R$ 6,02 no ensaio).
--    O sistema só grava itens pelas funções (SECURITY DEFINER), então ninguém da equipe precisa gravar direto.
DROP POLICY IF EXISTS "Staff can update order items" ON pontox.order_items;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON pontox.order_items FROM anon, authenticated;

-- 2) Pedido em mesa só pelo número, sem o QR Code: função antiga que o site não usa mais.
REVOKE EXECUTE ON FUNCTION pontox.create_dine_in_order(INTEGER, JSONB, TEXT, TEXT, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- 3) Consumo no local pelo cardápio: freio contra trote (o pedido lançado pela equipe não entra na conta).
--    Movimento real (Sabor da Carne): no máximo 1 comanda nova em 10 min e 10 unidades por pedido.
CREATE OR REPLACE FUNCTION pontox.create_local_order(p_items JSONB, p_idempotency_key TEXT, p_customer_name TEXT, p_phone TEXT, p_pay_pix BOOLEAN DEFAULT FALSE)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = pontox, extensions AS $function$
DECLARE
    v_name TEXT := LEFT(TRIM(COALESCE(p_customer_name, '')), 60);
    v_phone TEXT := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
    v_shift shifts;
    v_table restaurant_tables;
    v_order orders;
    v_result JSONB;
    v_total NUMERIC(10, 2);
    v_number INT;
BEGIN
    IF length(v_name) < 2 THEN
        RAISE EXCEPTION 'Informe o seu nome.';
    END IF;
    IF length(v_phone) NOT BETWEEN 10 AND 13 THEN
        RAISE EXCEPTION 'Confira o WhatsApp com DDD.';
    END IF;
    IF p_idempotency_key IS NULL OR length(p_idempotency_key) NOT BETWEEN 8 AND 64 THEN
        RAISE EXCEPTION 'Pedido inválido.';
    END IF;

    -- Um pedido de consumo local por vez: dois clientes ao mesmo tempo não pegam a mesma comanda
    PERFORM pg_advisory_xact_lock(hashtext('ponto_create_local_order'));

    -- Reenvio do mesmo pedido (clique duplo / internet caiu): devolve o que já foi criado
    SELECT o.* INTO v_order FROM orders o
      JOIN restaurant_tables rt ON rt.id = o.table_id AND rt.number >= 900
     WHERE o.idempotency_key = 'qr:' || rt.id || ':' || p_idempotency_key
     LIMIT 1;
    IF FOUND THEN
        SELECT COALESCE(SUM(unit_price * quantity), 0) INTO v_total
          FROM order_items WHERE order_id = v_order.id AND status <> 'CANCELLED';
        RETURN jsonb_build_object('order_number', v_order.order_number, 'duplicate', true, 'tab_id', v_order.tab_id, 'total', v_total);
    END IF;

    SELECT * INTO v_shift FROM shifts WHERE status = 'ABERTO' ORDER BY opened_at DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'A loja ainda não abriu.';
    END IF;

    -- Freio contra trote (28/12): pedido gigante
    IF NOT is_staff_order() AND jsonb_typeof(p_items) = 'array'
       AND (SELECT COALESCE(SUM((i->>'quantity')::NUMERIC), 0) FROM jsonb_array_elements(p_items) i) > 40 THEN
        RAISE EXCEPTION 'Pedido acima de 40 unidades. Peça no balcão, por favor.';
    END IF;

    -- Mesmo cliente (WhatsApp) com comanda aberta neste turno: pede de novo nela
    SELECT rt.* INTO v_table
      FROM tabs t JOIN restaurant_tables rt ON rt.id = t.table_id
     WHERE t.status = 'OPEN' AND t.shift_id = v_shift.id AND rt.number >= 900 AND rt.active
       AND rt.status <> 'AGUARDANDO_CONTA'
       AND t.notes LIKE '%WhatsApp ' || v_phone || '%'
     ORDER BY t.opened_at DESC
     LIMIT 1;

    IF v_table.id IS NULL THEN
        -- Freio contra trote (28/12): muitas comandas novas em sequência, cada uma com um telefone inventado
        IF NOT is_staff_order() AND (
            SELECT COUNT(DISTINCT o.tab_id) FROM orders o
              JOIN tabs t ON t.id = o.tab_id
              JOIN restaurant_tables rt ON rt.id = o.table_id
             WHERE rt.number >= 900 AND o.source = 'QR' AND t.opened_at > NOW() - INTERVAL '10 minutes') >= 8 THEN
            RAISE EXCEPTION 'Muitos pedidos no momento. Peça no balcão ou tente de novo em alguns minutos.';
        END IF;

        -- Primeira "mesa" interna livre (sem comanda aberta); se não houver, cria a próxima
        SELECT rt.* INTO v_table FROM restaurant_tables rt
         WHERE rt.number >= 900 AND rt.active AND rt.status = 'LIVRE'
           AND NOT EXISTS (SELECT 1 FROM tabs t WHERE t.table_id = rt.id AND t.status = 'OPEN')
         ORDER BY rt.number
         LIMIT 1;
        IF v_table.id IS NULL THEN
            SELECT GREATEST(COALESCE(MAX(number), 900), 900) + 1 INTO v_number FROM restaurant_tables WHERE number >= 900;
            INSERT INTO restaurant_tables (number, capacity, status, active, updated_by)
            VALUES (v_number, 1, 'LIVRE', true, 'sistema')
            RETURNING * INTO v_table;
        END IF;
    END IF;

    v_result := create_table_qr_order(v_table.qr_token, p_items, p_idempotency_key, v_name);

    SELECT * INTO v_order FROM orders WHERE idempotency_key = 'qr:' || v_table.id || ':' || p_idempotency_key;
    SELECT COALESCE(SUM(unit_price * quantity), 0) INTO v_total
      FROM order_items WHERE order_id = v_order.id AND status <> 'CANCELLED';

    -- O WhatsApp fica na comanda: a equipe vê quem é e o próximo pedido cai nela
    UPDATE tabs
       SET notes = 'CONSUMO LOCAL · WhatsApp ' || v_phone
     WHERE id = v_order.tab_id AND (notes IS NULL OR notes NOT LIKE '%WhatsApp ' || v_phone || '%');

    UPDATE orders
       SET notes = 'CARDÁPIO · CONSUMO LOCAL · ' || v_name
                   || CASE WHEN p_pay_pix THEN ' · VAI PAGAR POR PIX (' || to_char(v_total, 'FM999990D00') || ') - CONFERIR COMPROVANTE' ELSE '' END
     WHERE id = v_order.id;

    RETURN v_result || jsonb_build_object('tab_id', v_order.tab_id, 'total', v_total);
END;
$function$;
