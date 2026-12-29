import { Send } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { whatsAppAction } from '../whatsapp/useWhatsAppStatus';

interface Line { direction: 'IN' | 'BOT'; body: string }

/** Conversa de teste com o robô do Sanduba: responde de verdade, sem enviar nada nem precisar do WhatsApp ligado. */
export function BotSimulator() {
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState(false);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const question = text.trim();
    if (!question || busy) return;
    const history = lines;
    setLines([...history, { direction: 'IN', body: question }]);
    setText(''); setBusy(true); setError(null);
    try {
      const answer = await whatsAppAction<{ replies: string[]; handoff: boolean; error: string | null }>('simulate', { text: question, history });
      setLines((now) => [...now, ...answer.replies.map((body) => ({ direction: 'BOT' as const, body }))]);
      setHandoff(answer.handoff);
      if (answer.error) setError('A inteligência artificial não respondeu agora. O cliente receberia só a mensagem acima. Tente de novo em um minuto.');
    } catch {
      setError('Não consegui falar com o robô. Confira a internet e tente de novo.');
    } finally { setBusy(false); }
  };

  return (
    <div className="border-t border-line p-4 sm:p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-ink">Testar o robô</h4>
          <p className="text-[13px] text-ink-muted">Escreva como se fosse um cliente. Nada é enviado no WhatsApp.</p>
        </div>
        {lines.length > 0 && <button type="button" className="btn-secondary min-h-[40px] shrink-0 text-sm" disabled={busy} onClick={() => { setLines([]); setHandoff(false); setError(null); }}>Recomeçar</button>}
      </div>
      <div className="space-y-2 rounded-sm bg-surface-muted p-3" aria-live="polite">
        {lines.length === 0 && <p className="text-sm text-ink-muted">Exemplos: "oi", "vcs entregam no Cajueiro?", "qual pizza sem carne?"</p>}
        {lines.map((line, i) => (
          <p key={i} className={`w-fit max-w-[88%] whitespace-pre-wrap break-words rounded-md p-3 text-sm leading-relaxed text-ink ${line.direction === 'IN' ? 'bg-surface' : 'ml-auto bg-emerald-50'}`}>{line.body}</p>
        ))}
        {busy && <p className="text-right text-sm text-ink-muted">Robô escrevendo...</p>}
        {handoff && !busy && <p className="text-[13px] text-amber-800">Aqui o robô chamaria alguém da equipe e ficaria quieto nesta conversa.</p>}
      </div>
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      <form className="mt-2 flex gap-2" onSubmit={(e) => void send(e)}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} aria-label="Mensagem de teste" placeholder="Mensagem do cliente" className="h-11 min-w-0 flex-1 rounded-sm border border-line-strong bg-surface px-3 text-sm text-ink" />
        <button type="submit" className="btn-primary min-h-[44px]" disabled={busy || !text.trim()}><Send className="h-4 w-4" aria-hidden="true" />Enviar</button>
      </form>
    </div>
  );
}
