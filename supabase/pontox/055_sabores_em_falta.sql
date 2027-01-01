-- Sanduba do Del (só schema pontox), 01/01/2027, pedido do dono: Produtos → Sabores, caixinhas do que tem e do que está em falta.
-- A descrição continua dizendo só o que TEM (cardápio, garçom, painel e robô já leem dali). `flavor_list` guarda a lista inteira,
-- para o sabor em falta continuar na tela e voltar com um toque. Vazio = nunca mexeram: vale o que está na descrição.
BEGIN;
ALTER TABLE pontox.products ADD COLUMN IF NOT EXISTS flavor_list TEXT[];

-- Um toque pode mudar vários produtos (o suco de goiaba está no copo, na jarra e nos combos): grava tudo junto ou nada.
CREATE OR REPLACE FUNCTION pontox.save_flavors(p_items JSONB)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' AS $$
DECLARE
    v_uid UUID := require_role(ARRAY['MASTER', 'GERENTE']::app_role[]);
    v_item JSONB;
    v_count INT := 0;
BEGIN
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 60 THEN
        RAISE EXCEPTION 'Lista de sabores inválida.';
    END IF;
    -- Sempre na mesma ordem: dois aparelhos ao mesmo tempo não travam um ao outro
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'id' LOOP
        UPDATE products
           SET description = COALESCE(v_item->>'description', description),
               available = COALESCE((v_item->>'available')::BOOLEAN, available),
               flavor_list = CASE WHEN jsonb_typeof(v_item->'flavor_list') = 'array'
                                  THEN ARRAY(SELECT jsonb_array_elements_text(v_item->'flavor_list')) ELSE flavor_list END,
               updated_at = NOW()
         WHERE id = (v_item->>'id')::UUID AND NOT tracks_stock;
        IF NOT FOUND THEN RAISE EXCEPTION 'Produto não encontrado.'; END IF;
        v_count := v_count + 1;
    END LOOP;
    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (NULL, v_uid, 'SABORES_ALTERADOS', 'products', p_items->0->>'id', jsonb_build_object('items', p_items));
    RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION pontox.save_flavors(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION pontox.save_flavors(JSONB) TO authenticated;
COMMIT;
