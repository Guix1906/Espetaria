-- Sanduba do Del (schema pontox), 30/12, pedido do dono: o turno abre sozinho às 18h nos dias de funcionamento.
-- Sem turno aberto o cardápio não recebe pedido, e desde a 046 o turno se encerra sozinho de madrugada.
-- Regras:
--   1. só dentro do horário de pontox.delivery_hours_open (quinta não abre, a não ser que o dia tenha sido liberado em Configurações);
--   2. não abre se já houver turno aberto, nem se alguém já abriu um a partir das 17h (quem encerrou mais cedo não vê o turno voltar);
--   3. mesmo resultado do botão "Abrir turno" hoje: gaveta com R$ 0,00 e sem contagem (nenhum produto do Sanduba controla estoque);
--      item em falta continua em falta;
--   4. shifts.opened_by é obrigatório: vai o último Master/Gerente ativo que abriu turno. A verdade fica em initial_notes,
--      updated_by = 'sistema' e na auditoria (user_id vazio, automatic = true).
-- Feriado: acrescentar a data em v_closed.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION pontox.open_scheduled_shift(p_at TIMESTAMPTZ DEFAULT NOW())
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pontox', 'extensions' SET lock_timeout TO '10s' AS $$
DECLARE
    v_closed CONSTANT DATE[] := ARRAY[]::DATE[];
    v_local TIMESTAMP := p_at AT TIME ZONE 'America/Sao_Paulo';
    v_name TEXT := to_char(v_local, 'DD/MM/YYYY') || ' — Noite';
    v_owner UUID;
    v_shift_id UUID;
BEGIN
    IF v_local::DATE = ANY (v_closed) OR NOT COALESCE(delivery_hours_open(p_at), FALSE) THEN
        RETURN NULL;
    END IF;

    -- Espera quem estiver abrindo o turno na mão neste instante, para não abrir dois
    LOCK TABLE shifts IN SHARE ROW EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM shifts
                WHERE status = 'ABERTO'
                   OR opened_at >= (v_local::DATE + TIME '17:00') AT TIME ZONE 'America/Sao_Paulo') THEN
        RETURN NULL;
    END IF;

    SELECT p.id INTO v_owner
      FROM profiles p
      LEFT JOIN LATERAL (SELECT MAX(s.opened_at) AS last_open FROM shifts s WHERE s.opened_by = p.id) l ON TRUE
     WHERE p.is_active AND p.role IN ('MASTER', 'GERENTE')
     ORDER BY l.last_open DESC NULLS LAST, p.created_at
     LIMIT 1;
    IF v_owner IS NULL THEN
        RAISE EXCEPTION 'Nenhum Master ou Gerente ativo para abrir o turno.';
    END IF;

    INSERT INTO shifts (date, name, opened_by, initial_notes, cash_drawer_start, status, updated_by)
    VALUES (v_local::DATE, v_name, v_owner, 'Aberto sozinho no horário de funcionamento.', 0, 'ABERTO', 'sistema')
    RETURNING id INTO v_shift_id;

    INSERT INTO audit_logs (shift_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (v_shift_id, NULL, 'ABERTURA_TURNO', 'shifts', v_shift_id::TEXT,
            jsonb_build_object('automatic', TRUE, 'shift_name', v_name, 'items_count', 0));
    RETURN v_shift_id;
END;
$$;

REVOKE ALL ON FUNCTION pontox.open_scheduled_shift(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

-- 18h00 às 18h10 na loja (cron em UTC): a primeira passada abre, as outras só insistem se ela falhar
SELECT cron.schedule('pontox-abrir-turno', '0-10 21 * * *', 'SELECT pontox.open_scheduled_shift();');
COMMIT;
SELECT 'TURNO_ABRE_SOZINHO_047_OK' AS resultado;
