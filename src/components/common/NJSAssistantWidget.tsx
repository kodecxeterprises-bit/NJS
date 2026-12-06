import React, { FormEvent, useState } from 'react';
import { useAuth } from '../../context/AuthContext';

type ChatMessage = { role: 'user' | 'assistant'; content: string };
type SuggestedLink = { label: string; path: string };

interface NJSAssistantWidgetProps {
  onNavigate: (path: string) => void;
}

export const NJSAssistantWidget: React.FC<NJSAssistantWidgetProps> = ({ onNavigate }) => {
  const { apiFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', content: "Hey! I'm NJS Assistant. Ask me about the platform, features, FAQs, or where to find something. I can point you in the right direction." },
  ]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [links, setLinks] = useState<SuggestedLink[]>([]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!message || busy) return;
    const next = [...messages, { role: 'user' as const, content: message }];
    setMessages(next);
    setDraft('');
    setBusy(true);
    setError('');
    setLinks([]);
    try {
      const result = await apiFetch('/api/ai/site-assistant', {
        method: 'POST',
        body: JSON.stringify({
          message,
          history: next.slice(-8).map(({ role, content }) => ({ role, content })),
        }),
      });
      setMessages((current) => [...current, { role: 'assistant', content: String(result.answer ?? 'I could not prepare an answer just now.') }]);
      setLinks(Array.isArray(result.links) ? result.links.filter((item: any) => typeof item?.label === 'string' && typeof item?.path === 'string') : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'NJS Assistant could not respond. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed bottom-5 right-5 z-[70]">
      {open && (
        <section className="mb-3 flex h-[560px] max-h-[70vh] w-[390px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-3xl border border-outline-variant/50 bg-surface-container-lowest shadow-2xl" aria-label="NJS Assistant chat">
          <header className="flex items-center justify-between bg-primary px-4 py-3 text-on-primary">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-on-primary/15"><span className="material-symbols-outlined">support_agent</span></span>
              <div><p className="text-sm font-bold">NJS Assistant</p><p className="text-[11px] opacity-80">Platform guide · FAQs · Navigation</p></div>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full p-2 transition hover:bg-on-primary/15" aria-label="Close assistant"><span className="material-symbols-outlined">close</span></button>
          </header>
          <div className="flex-1 space-y-3 overflow-y-auto bg-surface p-3">
            <div aria-live="polite" className="sr-only">
              {messages.length > 0 && messages[messages.length - 1].role === 'assistant' ? messages[messages.length - 1].content : ''}
            </div>
            {messages.map((item, index) => (
              <div key={index} className={item.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div className={item.role === 'user' ? 'max-w-[88%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2.5 text-sm leading-relaxed text-on-primary' : 'max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-bl-md bg-surface-container-high px-3.5 py-2.5 text-sm leading-relaxed text-on-surface'}>
                  {item.content}
                </div>
              </div>
            ))}
            {busy && <div className="w-fit rounded-2xl bg-surface-container-high px-3.5 py-2.5 text-xs text-on-surface-variant">NJS Assistant is thinking…</div>}
            {error && <p role="alert" className="rounded-xl bg-error-container px-3 py-2 text-xs text-on-error-container">{error}</p>}
            {links.length > 0 && <div className="flex flex-wrap gap-2">{links.map((link) => <button key={link.path} type="button" onClick={() => { onNavigate(link.path.replace(/^\//, '')); setOpen(false); }} className="rounded-full border border-primary/30 px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/10">{link.label} ↗</button>)}</div>}
          </div>
          <form onSubmit={send} className="flex items-end gap-2 border-t border-outline-variant/40 bg-surface-container-lowest p-3">
            <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={1} maxLength={2000} placeholder="Ask NJS Assistant…" className="max-h-24 min-h-11 flex-1 resize-y rounded-xl border border-outline-variant bg-surface px-3 py-3 text-sm text-on-surface outline-none focus:border-primary" />
            <button type="submit" disabled={busy || !draft.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40" aria-label="Send message"><span className="material-symbols-outlined">send</span></button>
          </form>
        </section>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-2 rounded-full bg-primary px-5 py-3.5 text-sm font-bold text-on-primary shadow-xl transition hover:scale-[1.02]" aria-label="Open NJS Assistant">
          <span className="material-symbols-outlined">auto_awesome</span><span>{open ? 'Close chat' : 'Ask NJS'}</span>
        </button>
      </div>
    </div>
  );
};
