import { useEffect, useState } from 'react';
import { isSupabaseConfigured, supabase } from '../../lib/supabase';
import { useDeliveryStore } from '../../stores/useDeliveryStore';
import { usePrintStore } from '../../stores/usePrintStore';
import { useShiftStore } from '../../stores/useShiftStore';
import { useStockStore } from '../../stores/useStockStore';
import { useTableStore } from '../../stores/useTableStore';
import { STATUS_FUNCTION, type WhatsAppStatus } from '../whatsapp/useWhatsAppStatus';
import { droppedLines } from '../whatsapp/whatsappLines';
import { computeDashboard } from './dashboardMetrics';

/** Respostas fixas do robô (sem IA), iguais a MEDIA_REPLY/HANDOFF_FALLBACK em supabase/functions/whatsapp-bot/logic.ts. */
const BOT_CANNED_REPLIES = [
  'Ainda não consigo ouvir áudios nem ver imagens por aqui. Pode me escrever sua dúvida?',
  'Vou chamar alguém da equipe para te ajudar, só um instante.',
];

interface BotHealth {
  /** Última falha do robô do WhatsApp (gravada pela Edge Function whatsapp-bot). */
  errorAt: string | null;
  link: { connected: boolean | null; lastIncomingAt: string | null; botOn: boolean; secondDown: boolean } | null;
}

/** Saúde do robô do WhatsApp, só para os avisos. `enabled` evita consultar em tela que não mostra avisos. */
function useBotHealth(enabled: boolean): BotHealth {
  const [errorAt, setErrorAt] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled || !isSupabaseConfigured) return;
    let alive = true;
    const load = async () => {
      const { data } = await supabase.from('audit_logs').select('created_at').eq('action', 'WHATSAPP_BOT_ERRO')
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      let at: string | null = data?.created_at ?? null;
      if (at) {
        // Robô já respondeu com a IA depois da falha: o alerta some
        const { data: replies } = await supabase.from('whatsapp_bot_messages').select('body')
          .eq('direction', 'BOT').gt('created_at', at).limit(20);
        if ((replies ?? []).some((r) => !BOT_CANNED_REPLIES.includes(r.body))) at = null;
      }
      if (alive) setErrorAt(at);
    };
    void load();
    const id = window.setInterval(() => void load(), 60000);
    return () => { alive = false; window.clearInterval(id); };
  }, [enabled]);

  // Robô ligado ao WhatsApp? (conexão + última mensagem de cliente), a cada 3 min
  const [link, setLink] = useState<BotHealth['link']>(null);
  useEffect(() => {
    if (!enabled || !isSupabaseConfigured) return;
    let alive = true;
    const load = async () => {
      const [settingsRes, lastInRes, connLogRes, statusRes] = await Promise.all([
        supabase.from('restaurant_settings').select('whatsapp_bot').limit(1).maybeSingle(),
        supabase.from('whatsapp_bot_messages').select('created_at').eq('direction', 'IN').order('created_at', { ascending: false }).limit(1).maybeSingle(),
        supabase.from('audit_logs').select('new_data').eq('action', 'WHATSAPP_CONEXAO').order('created_at', { ascending: false }).limit(10),
        supabase.functions.invoke(STATUS_FUNCTION, { body: {} }).catch(() => ({ data: null, error: true })),
      ]);
      const mode = String((settingsRes.data?.whatsapp_bot as { mode?: string } | null)?.mode ?? 'OFF');
      let connected: boolean | null = null;
      const status = statusRes as { data: WhatsAppStatus | null; error: unknown };
      if (!status.error && status.data && typeof status.data.connected === 'boolean' && !status.data.error) connected = status.data.connected;
      else {
        // Registro do segundo número não diz nada sobre o principal
        const logs = (connLogRes.data ?? []).map((row) => row.new_data as { state?: string; line?: number } | null);
        const state = String(logs.find((log) => log?.line !== 2)?.state ?? '');
        if (state === 'open') connected = true;
        else if (state === 'close') connected = false;
      }
      if (alive) setLink({ connected, lastIncomingAt: lastInRes.data?.created_at ?? null, botOn: mode !== 'OFF', secondDown: !status.error && droppedLines(status.data).some((l) => l.line === 2) });
    };
    void load();
    const id = window.setInterval(() => void load(), 180000);
    return () => { alive = false; window.clearInterval(id); };
  }, [enabled]);

  return { errorAt, link };
}

/** Situação do turno agora (quadro, avisos e "Turno agora"). O relógio anda de 30 em 30 segundos. */
export function useDashboard({ withBot = false }: { withBot?: boolean } = {}) {
  const { currentShift } = useShiftStore();
  const { tables, tabs, orders, orderItems, payments } = useTableStore();
  const { deliveryOrders } = useDeliveryStore();
  const { stockMovements } = useStockStore();
  const { jobs } = usePrintStore();
  const bot = useBotHealth(withBot);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(id); }, []);

  const d = computeDashboard({
    shiftId: currentShift?.id ?? null, tables, tabs, orders, orderItems, payments, deliveryOrders, stockMovements, jobs,
    printerMonitored: isSupabaseConfigured, now, botErrorAt: bot.errorAt,
    botLink: bot.link ? { ...bot.link, shiftOpenedAt: currentShift?.opened_at ?? null } : null,
  });
  return { d, now, currentShift, tables };
}
