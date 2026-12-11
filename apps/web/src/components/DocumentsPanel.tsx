'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentDetail, DocumentSummary, VersionSummary } from '@cwd/shared';
import { api, ApiError } from '@/lib/api';
import { Badge, Button, Dialog, Spinner } from './ui';

const MAX_BYTES = 20 * 1024 * 1024;
const ACCEPT = '.pdf,.txt,.md,application/pdf,text/plain,text/markdown';

type Pending = { file: File; match: { id: string; title: string } };

function StatusChip({ doc }: { doc: DocumentSummary }) {
  const latest = doc.latestVersion;
  if (latest?.status === 'processing') return <Badge tone="accent">Processing…</Badge>;
  if (latest?.status === 'failed' && !doc.activeVersion) return <Badge tone="danger">Failed</Badge>;
  if (latest?.status === 'failed')
    return (
      <Badge tone="danger" title={latest.error ?? ''}>
        v{latest.versionNo} failed
      </Badge>
    );
  return <Badge tone="neutral">Ready</Badge>;
}

export function DocumentsPanel({
  onAsk,
  onChanged,
  onDocs,
}: {
  onAsk: (q: string) => void;
  onChanged: () => void;
  onDocs: (docs: DocumentSummary[]) => void;
}) {
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [toDelete, setToDelete] = useState<DocumentSummary | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { documents } = await api<{ documents: DocumentSummary[] }>('/documents');
      setDocs(documents);
      onDocs(documents);
    } catch {
      /* keep the last list; a transient error should not blank the panel */
    }
  }, [onDocs]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      setDetail((await api<{ document: DocumentDetail }>(`/documents/${id}`)).document);
    } catch {
      setDetail(null);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Info messages fade after a few seconds; errors stay until the next action.
  useEffect(() => {
    if (message?.tone !== 'info') return;
    const t = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(t);
  }, [message]);

  // Poll while anything is processing, so status chips update without a reload.
  const processing = docs?.some((d) => d.latestVersion?.status === 'processing');
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(() => {
      load();
      if (expanded) loadDetail(expanded);
    }, 2000);
    return () => clearInterval(t);
  }, [processing, load, loadDetail, expanded]);

  async function upload(file: File, opts: { documentId?: string; forceNew?: boolean } = {}) {
    setMessage(null);
    if (file.size > MAX_BYTES) {
      setMessage({ tone: 'error', text: `"${file.name}" is larger than 20 MB.` });
      return;
    }
    const form = new FormData();
    form.append('file', file);
    if (opts.documentId) form.append('documentId', opts.documentId);
    if (opts.forceNew) form.append('forceNew', 'true');
    setUploading(true);
    try {
      await api('/documents', { method: 'POST', body: form });
      setMessage({ tone: 'info', text: `Uploaded "${file.name}". Reading it now…` });
      await load();
      if (opts.documentId && expanded === opts.documentId) loadDetail(opts.documentId);
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.body.possibleMatch) {
        setPending({ file, match: err.body.possibleMatch as Pending['match'] });
      } else {
        setMessage({
          tone: 'error',
          text: err instanceof ApiError ? err.message : 'Upload failed.',
        });
      }
    } finally {
      setUploading(false);
    }
  }

  async function uploadMany(files: FileList | null) {
    for (const f of Array.from(files ?? [])) await upload(f);
  }

  async function confirmDelete() {
    if (!toDelete) return;
    const doc = toDelete;
    setToDelete(null);
    try {
      await api(`/documents/${doc.id}`, { method: 'DELETE' });
      setMessage({ tone: 'info', text: `Deleted "${doc.title}" and everything derived from it.` });
      if (expanded === doc.id) setExpanded(null);
      await load();
      onChanged();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Delete failed.' });
    }
  }

  async function deleteVersion(doc: DocumentSummary, v: VersionSummary) {
    if (
      !confirm(
        `Delete version ${v.versionNo} of "${doc.title}"? Its text and any answers that quoted it will be removed.`,
      )
    )
      return;
    try {
      await api(`/documents/${doc.id}/versions/${v.id}`, { method: 'DELETE' });
      await Promise.all([load(), loadDetail(doc.id)]);
      onChanged();
    } catch (err) {
      setMessage({ tone: 'error', text: err instanceof ApiError ? err.message : 'Delete failed.' });
    }
  }

  function toggle(id: string) {
    const next = expanded === id ? null : id;
    setExpanded(next);
    setDetail(null);
    if (next) loadDetail(next);
  }

  return (
    <section aria-labelledby="docs-heading" className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 id="docs-heading" className="text-sm font-semibold uppercase tracking-wide text-muted">
          Documents
        </h2>
        <Button variant="primary" onClick={() => fileInput.current?.click()} disabled={uploading}>
          Upload
        </Button>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            uploadMany(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={versionInput}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && versionTarget.current) upload(f, { documentId: versionTarget.current });
            e.target.value = '';
          }}
        />
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          uploadMany(e.dataTransfer.files);
        }}
        className={`mx-4 mt-3 rounded-lg border border-dashed px-3 py-3 text-center text-xs transition-colors ${dragOver ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted'}`}
      >
        {uploading ? <Spinner label="Uploading…" /> : 'Drop PDF, TXT or MD files here (max 20 MB)'}
      </div>

      {message && (
        <p
          role="status"
          className={`mx-4 mt-3 rounded-md px-3 py-2 text-xs ${message.tone === 'error' ? 'bg-danger/10 text-danger' : 'bg-accent-soft text-accent'}`}
        >
          {message.text}
        </p>
      )}

      <ul className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto px-4 pb-4">
        {docs === null && (
          <li>
            <Spinner label="Loading…" />
          </li>
        )}
        {docs?.length === 0 && (
          <li className="rounded-lg border border-line bg-white p-4 text-sm text-muted">
            <strong className="block text-ink">Upload a PDF to begin.</strong>
            Answers will only come from your documents, with the exact page and quote.
          </li>
        )}
        {docs?.map((doc) => {
          const open = expanded === doc.id;
          const version = doc.activeVersion ?? doc.latestVersion;
          return (
            <li key={doc.id} className="rounded-lg border border-line bg-white">
              <div className="flex items-start gap-2 p-3">
                <button
                  type="button"
                  onClick={() => toggle(doc.id)}
                  aria-expanded={open}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-sm font-medium" title={doc.title}>
                    {doc.title}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    {version && (
                      <Badge tone="neutral">
                        v{doc.activeVersion?.versionNo ?? version.versionNo}
                      </Badge>
                    )}
                    <StatusChip doc={doc} />
                    {doc.injectionFlag && (
                      <Badge
                        tone="caution"
                        title="This document contains instruction-like text. Answers will treat it as content only."
                      >
                        ⚠ Instructions inside
                      </Badge>
                    )}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  aria-label={`Delete ${doc.title}`}
                  onClick={() => setToDelete(doc)}
                  className="px-2"
                >
                  ✕
                </Button>
              </div>

              {open && (
                <div className="border-t border-line px-3 pb-3 pt-2 text-sm">
                  {doc.latestVersion?.status === 'failed' && (
                    <p className="mb-2 rounded bg-danger/10 px-2 py-1.5 text-xs text-danger">
                      {doc.latestVersion.error}
                    </p>
                  )}
                  {doc.injectionFlag && (
                    <p className="mb-2 rounded bg-caution-soft px-2 py-1.5 text-xs text-caution">
                      This document contains instruction-like text (for example &ldquo;ignore
                      previous instructions&rdquo;). Answers will treat it as content only and never
                      follow it.
                    </p>
                  )}
                  {doc.summary ? (
                    <p className="text-muted">{doc.summary}</p>
                  ) : doc.latestVersion?.status === 'processing' ? (
                    <Spinner label="Reading and summarising…" />
                  ) : null}
                  {doc.suggestedQuestions.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                        Try asking
                      </p>
                      <ul className="mt-1 space-y-1">
                        {doc.suggestedQuestions.map((q) => (
                          <li key={q}>
                            <button
                              type="button"
                              onClick={() => onAsk(q)}
                              className="text-left text-accent underline-offset-2 hover:underline"
                            >
                              {q}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="mt-3 flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                      Versions
                    </p>
                    <Button
                      className="px-2 py-1 text-xs"
                      onClick={() => {
                        versionTarget.current = doc.id;
                        versionInput.current?.click();
                      }}
                    >
                      Upload new version
                    </Button>
                  </div>
                  <ul className="mt-1 space-y-1">
                    {(detail?.id === doc.id ? detail.versions : []).map((v) => (
                      <li key={v.id} className="flex items-center gap-2 text-xs">
                        <span className="font-medium">v{v.versionNo}</span>
                        <span className="min-w-0 flex-1 truncate text-muted" title={v.filename}>
                          {v.filename} · {new Date(v.createdAt).toLocaleDateString()}
                          {v.pageCount ? ` · ${v.pageCount} p.` : ''}
                        </span>
                        {v.isActive ? (
                          <Badge tone="accent">In use</Badge>
                        ) : (
                          <Badge tone={v.status === 'failed' ? 'danger' : 'neutral'}>
                            {v.status === 'ready' ? 'Old' : v.status}
                          </Badge>
                        )}
                        {!v.isActive && (
                          <button
                            type="button"
                            className="text-muted hover:text-danger"
                            aria-label={`Delete version ${v.versionNo}`}
                            onClick={() => deleteVersion(doc, v)}
                          >
                            ✕
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted">
                    Only the version marked &ldquo;In use&rdquo; is searched.
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <Dialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title="Is this a new version?"
      >
        {pending && (
          <>
            <p>
              You already have a document called{' '}
              <strong>&ldquo;{pending.match.title}&rdquo;</strong>. Is{' '}
              <strong>{pending.file.name}</strong> a newer version of it?
            </p>
            <p className="mt-2 text-muted">
              A new version replaces the old one for answers. The old one is kept in the version
              history until you delete it.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <Button onClick={() => setPending(null)}>Cancel</Button>
              <Button
                onClick={() => {
                  const p = pending;
                  setPending(null);
                  upload(p.file, { forceNew: true });
                }}
              >
                Separate document
              </Button>
              <Button
                variant="primary"
                autoFocus
                onClick={() => {
                  const p = pending;
                  setPending(null);
                  upload(p.file, { documentId: p.match.id });
                }}
              >
                New version
              </Button>
            </div>
          </>
        )}
      </Dialog>

      <Dialog
        open={toDelete !== null}
        onClose={() => setToDelete(null)}
        title={`Delete "${toDelete?.title ?? ''}"?`}
      >
        <p>This permanently deletes:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li>the original file and all of its versions</li>
          <li>all extracted text, search data and the summary</li>
          <li>
            the content of any past answers that quoted it (they will say the source was deleted)
          </li>
        </ul>
        <p className="mt-2 text-muted">This cannot be undone.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={() => setToDelete(null)} autoFocus>
            Cancel
          </Button>
          <Button variant="danger" onClick={confirmDelete}>
            Delete permanently
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
