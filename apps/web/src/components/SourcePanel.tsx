'use client';
import { useEffect, useMemo, useState } from 'react';
import type { ChunkView } from '@cwd/shared';
import { api } from '@/lib/api';
import { findQuote } from '@/lib/highlight';
import { Badge, Button, Spinner } from './ui';
import { displayQuote, type SourceRef } from './ChatPanel';

export function SourcePanel({
  source,
  onClose,
}: {
  source: SourceRef | null;
  onClose: () => void;
}) {
  const [chunk, setChunk] = useState<ChunkView | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'gone'>('idle');

  const ref = source?.kind === 'citation' ? source.citation : source?.passage;
  const quote = source?.kind === 'citation' ? source.citation.quote : null;

  useEffect(() => {
    if (!ref) return;
    let cancelled = false;
    setState('loading');
    setChunk(null);
    api<{ chunk: ChunkView }>(`/documents/${ref.documentId}/chunks/${ref.chunkId}`)
      .then((r) => {
        if (!cancelled) {
          setChunk(r.chunk);
          setState('idle');
        }
      })
      .catch(() => {
        if (!cancelled) setState('gone');
      });
    return () => {
      cancelled = true;
    };
  }, [ref?.documentId, ref?.chunkId]); // only refetch when the passage changes

  const pieces = useMemo(() => {
    if (!chunk) return [];
    const ranges = quote ? findQuote(chunk.content, quote) : [];
    const out: { text: string; mark: boolean }[] = [];
    let pos = 0;
    for (const [s, e] of ranges) {
      if (s > pos) out.push({ text: chunk.content.slice(pos, s), mark: false });
      out.push({ text: chunk.content.slice(s, e), mark: true });
      pos = e;
    }
    out.push({ text: chunk.content.slice(pos), mark: false });
    return out;
  }, [chunk, quote]);

  // Scroll the highlighted quote into view.
  useEffect(() => {
    document.getElementById('source-mark')?.scrollIntoView({ block: 'center' });
  }, [pieces]);

  if (!source) {
    return (
      <aside aria-label="Source" className="hidden p-5 text-sm text-muted lg:block">
        <p className="font-medium text-ink">Sources appear here</p>
        <p className="mt-1">
          Click a numbered marker in an answer to see the exact passage it came from.
        </p>
      </aside>
    );
  }

  return (
    <aside aria-label="Source" className="flex min-h-0 flex-col">
      <div className="flex items-start gap-2 border-b border-line px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" title={ref?.documentTitle}>
            {ref?.documentTitle}
          </p>
          <p className="mt-1 flex flex-wrap gap-1.5">
            <Badge tone="neutral">Version {chunk?.versionNo ?? ref?.versionNo}</Badge>
            <Badge tone="neutral">Page {chunk?.page ?? ref?.page}</Badge>
            {chunk?.isOcr && (
              <Badge
                tone="caution"
                title="This page was read from a scanned image. Please check the original."
              >
                OCR — please verify
              </Badge>
            )}
          </p>
        </div>
        <Button variant="ghost" onClick={onClose} aria-label="Close source panel" className="px-2">
          ✕
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {state === 'loading' && <Spinner label="Loading passage…" />}
        {state === 'gone' && (
          <p className="text-sm text-muted">
            This passage is no longer available. Its document or version may have been deleted.
          </p>
        )}
        {chunk && (
          <>
            {quote && (
              <p className="mb-3 rounded-md border-l-4 border-accent bg-accent-soft px-3 py-2 text-sm italic">
                &ldquo;{displayQuote(quote)}&rdquo;
              </p>
            )}
            <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-ink">
              {pieces.map((p, i) =>
                p.mark ? (
                  <mark
                    key={i}
                    id={i === pieces.findIndex((x) => x.mark) ? 'source-mark' : undefined}
                    className="rounded bg-yellow-200 px-0.5"
                  >
                    {p.text}
                  </mark>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )}
            </pre>
          </>
        )}
      </div>
    </aside>
  );
}
