'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, Citation, ClosestPassage, Conversation } from '@cwd/shared';
import { api, ApiError } from '@/lib/api';
import { Button, Spinner } from './ui';

/** Table-row quotes are stored verbatim ('| a | b |'); show them without the outer pipes. */
export function displayQuote(q: string) {
  return q
    .replace(/^\s*\|\s*/, '')
    .replace(/\s*\|\s*$/, '')
    .replace(/\s*\|\s*/g, ' · ');
}

export type SourceRef =
  { kind: 'citation'; citation: Citation } | { kind: 'passage'; passage: ClosestPassage };

/**
 * Renders answer text: paragraphs, "- " bullet lists, **bold**, and [n] markers as buttons that
 * open the source panel. Built from React elements (no HTML injection from model output).
 */
function AnswerText({ msg, onSource }: { msg: ChatMessage; onSource: (s: SourceRef) => void }) {
  const inline = (text: string, key: string) =>
    text.split(/(\[\d+\]|\*\*[^*]+\*\*)/g).map((part, i) => {
      const k = `${key}-${i}`;
      const bold = /^\*\*([^*]+)\*\*$/.exec(part)?.[1];
      if (bold)
        return (
          <strong key={k} className="font-semibold text-ink">
            {bold}
          </strong>
        );
      const n = /^\[(\d+)\]$/.exec(part)?.[1];
      const c = n ? msg.citations.find((x) => x.n === Number(n)) : undefined;
      if (!c) return <span key={k}>{part}</span>;
      return (
        <button
          key={k}
          type="button"
          onClick={() => onSource({ kind: 'citation', citation: c })}
          className="mx-0.5 rounded bg-accent-soft px-1 align-baseline text-xs font-semibold text-accent hover:bg-accent hover:text-white"
          aria-label={`Source ${c.n}: ${c.documentTitle}, version ${c.versionNo}, page ${c.page}`}
        >
          {c.n}
        </button>
      );
    });

  // Group consecutive bullet lines into one list; other lines become paragraphs.
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of msg.content.split('\n')) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line)?.[1];
    const text = bullet ?? line;
    if (!text.trim()) continue;
    const last = blocks.at(-1);
    if (last && last.list === (bullet !== undefined) && bullet !== undefined) last.lines.push(text);
    else blocks.push({ list: bullet !== undefined, lines: [text] });
  }
  return (
    <div className="space-y-2 leading-relaxed">
      {blocks.map((b, i) =>
        b.list ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {b.lines.map((l, j) => (
              <li key={j}>{inline(l, `${i}-${j}`)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{inline(b.lines[0]!, `${i}`)}</p>
        ),
      )}
    </div>
  );
}

function Message({ msg, onSource }: { msg: ChatMessage; onSource: (s: SourceRef) => void }) {
  if (msg.role === 'user') {
    return (
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-sm text-white">
        <p className="whitespace-pre-wrap">{msg.content}</p>
      </div>
    );
  }
  if (msg.status === 'redacted') {
    return (
      <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-dashed border-line px-4 py-2.5 text-sm italic text-muted">
        {msg.content}
      </div>
    );
  }
  if (msg.status === 'refused') {
    // A refusal is the app working as intended, so it is styled calmly, not as an error.
    return (
      <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-caution/20 bg-caution-soft px-4 py-3 text-sm">
        <p className="font-medium text-caution">{msg.content}</p>
        <p className="mt-1 text-xs text-caution/80">
          Sorry, I looked through your documents but couldn’t find a clear answer. I only answer
          when your documents support it, so you never get a guess. Try rephrasing, or check the
          passages below.
        </p>
        {msg.closestPassages.length > 0 && (
          <div className="mt-2">
            <p className="text-xs font-semibold text-ink">You may want to look at:</p>
            <ul className="mt-1 space-y-1">
              {msg.closestPassages.map((p) => (
                <li key={p.chunkId}>
                  <button
                    type="button"
                    onClick={() => onSource({ kind: 'passage', passage: p })}
                    className="text-left text-xs text-accent underline-offset-2 hover:underline"
                  >
                    {p.documentTitle} · v{p.versionNo} · p. {p.page}: &ldquo;
                    {p.preview.slice(0, 90)}…&rdquo;
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="max-w-[85%] rounded-2xl rounded-bl-sm border border-line bg-white px-4 py-3 text-sm">
      <AnswerText msg={msg} onSource={onSource} />
      {msg.citations.length > 0 && (
        <ol className="mt-3 space-y-1 border-t border-line pt-2">
          {msg.citations.map((c) => (
            <li key={c.n}>
              <button
                type="button"
                onClick={() => onSource({ kind: 'citation', citation: c })}
                className="flex w-full gap-2 text-left text-xs text-muted hover:text-ink"
              >
                <span className="font-semibold text-accent">[{c.n}]</span>
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-ink">{c.documentTitle}</span> · v{c.versionNo} ·
                  p. {c.page}
                  {c.isOcr && <span className="ml-1 text-caution">· OCR</span>}
                  <span className="block truncate italic">
                    &ldquo;{displayQuote(c.quote)}&rdquo;
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function ChatPanel({
  onSource,
  askRequest,
  hasReadyDocs,
  refreshKey,
}: {
  onSource: (s: SourceRef) => void;
  askRequest: { question: string; nonce: number } | null;
  hasReadyDocs: boolean;
  refreshKey: number;
}) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const lastNonce = useRef<number | null>(null);

  const loadConversations = useCallback(async () => {
    const { conversations } = await api<{ conversations: Conversation[] }>('/conversations');
    setConversations(conversations);
    return conversations;
  }, []);

  const openConversation = useCallback(async (id: string | null) => {
    setActiveId(id);
    setError(null);
    if (!id) return setMessages([]);
    const { messages } = await api<{ messages: ChatMessage[] }>(`/conversations/${id}/messages`);
    setMessages(messages);
  }, []);

  useEffect(() => {
    loadConversations()
      .then((c) => openConversation(c[0]?.id ?? null))
      .catch(() => {});
  }, [loadConversations, openConversation]);

  // After a document is deleted, reload: some answers may have been redacted.
  useEffect(() => {
    if (refreshKey > 0 && activeId) openConversation(activeId).catch(() => {});
  }, [refreshKey]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || busy) return;
      setBusy(true);
      setError(null);
      setInput('');
      try {
        let id = activeId;
        if (!id) {
          const { conversation } = await api<{ conversation: Conversation }>('/conversations', {
            method: 'POST',
            json: {},
          });
          id = conversation.id;
          setActiveId(id);
        }
        // Show the question immediately while we search.
        setMessages((m) => [
          ...m,
          {
            id: 'pending',
            role: 'user',
            content: q,
            citations: [],
            closestPassages: [],
            status: 'ok',
            createdAt: new Date().toISOString(),
          },
        ]);
        const res = await api<{ question: ChatMessage; answer: ChatMessage }>(
          `/conversations/${id}/messages`,
          { method: 'POST', json: { question: q } },
        );
        setMessages((m) => [...m.filter((x) => x.id !== 'pending'), res.question, res.answer]);
        loadConversations().catch(() => {});
      } catch (err) {
        setMessages((m) => m.filter((x) => x.id !== 'pending'));
        setInput(q);
        setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      } finally {
        setBusy(false);
      }
    },
    [activeId, busy, loadConversations],
  );

  // A suggested question was clicked in the documents panel.
  useEffect(() => {
    if (askRequest && askRequest.nonce !== lastNonce.current) {
      lastNonce.current = askRequest.nonce;
      ask(askRequest.question);
    }
  }, [askRequest, ask]);

  async function removeConversation() {
    if (!activeId || !confirm('Delete this conversation?')) return;
    await api(`/conversations/${activeId}`, { method: 'DELETE' });
    const rest = await loadConversations();
    openConversation(rest[0]?.id ?? null);
  }

  return (
    <section aria-labelledby="chat-heading" className="flex min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <h2 id="chat-heading" className="sr-only">
          Chat
        </h2>
        <label htmlFor="conv" className="sr-only">
          Conversation
        </label>
        <select
          id="conv"
          value={activeId ?? ''}
          onChange={(e) => openConversation(e.target.value || null)}
          className="min-w-0 flex-1 rounded-md border border-line bg-white px-2 py-1.5 text-sm"
        >
          {activeId === null && <option value="">New conversation</option>}
          {conversations.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
        <Button onClick={() => openConversation(null)} disabled={busy}>
          New chat
        </Button>
        {activeId && (
          <Button variant="ghost" onClick={removeConversation} aria-label="Delete conversation">
            Delete
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5" aria-live="polite">
        {messages.length === 0 && !busy && (
          <div className="mx-auto mt-10 max-w-md text-center text-sm text-muted">
            <p className="text-base font-medium text-ink">Ask anything about your documents.</p>
            <p className="mt-2">
              {hasReadyDocs
                ? 'Answers quote the exact passage, with document, version and page. If your documents don’t contain the answer, I’ll say so.'
                : 'Upload a PDF to begin. Answers will only come from your documents.'}
            </p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex'}>
            <Message msg={m} onSource={onSource} />
          </div>
        ))}
        {busy && (
          <div className="flex">
            <div className="rounded-2xl border border-line bg-white px-4 py-3">
              <Spinner label="Searching your documents and checking every quote…" />
            </div>
          </div>
        )}
        <div ref={bottom} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
        className="border-t border-line p-3"
      >
        {error && (
          <p role="alert" className="mb-2 rounded-md bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex items-end gap-2">
          <label htmlFor="question" className="sr-only">
            Your question
          </label>
          <textarea
            id="question"
            rows={2}
            value={input}
            maxLength={2000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                ask(input);
              }
            }}
            placeholder={
              hasReadyDocs ? 'Ask a question about your documents…' : 'Upload a document first…'
            }
            className="min-h-[44px] flex-1 resize-none rounded-lg border border-line bg-white px-3 py-2 text-sm"
          />
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !input.trim()}
            className="h-[44px] px-4"
          >
            Ask
          </Button>
        </div>
        <p className="mt-1.5 text-[11px] text-muted">Enter to send · Shift+Enter for a new line</p>
      </form>
    </section>
  );
}
