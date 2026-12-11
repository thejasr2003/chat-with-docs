'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { DocumentSummary, PublicUser } from '@cwd/shared';
import { api, ApiError } from '@/lib/api';
import { ChatPanel, type SourceRef } from '@/components/ChatPanel';
import { DocumentsPanel } from '@/components/DocumentsPanel';
import { SourcePanel } from '@/components/SourcePanel';
import { Button, Dialog, Spinner } from '@/components/ui';

export default function AppPage() {
  const router = useRouter();
  const [user, setUser] = useState<PublicUser | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  const [askRequest, setAskRequest] = useState<{ question: string; nonce: number } | null>(null);
  const [hasReadyDocs, setHasReadyDocs] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    api<{ user: PublicUser }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => router.replace('/login'));
  }, [router]);

  const onDocs = useCallback((docs: DocumentSummary[]) => {
    setHasReadyDocs(docs.some((d) => d.activeVersion));
  }, []);

  const onChanged = useCallback(() => {
    // A delete may have redacted answers or removed the passage being viewed.
    setRefreshKey((k) => k + 1);
    setSource(null);
  }, []);

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    router.replace('/');
  }

  async function deleteAccount(e: React.FormEvent) {
    e.preventDefault();
    setDeleteError(null);
    try {
      await api('/account', { method: 'DELETE', json: { password } });
      router.replace('/');
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not delete the account.');
    }
  }

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <Spinner label="Loading…" />
      </main>
    );
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-2.5">
        <span className="font-semibold text-accent">DocChat</span>
        <span className="hidden text-xs text-muted sm:inline">
          Answers only from your documents
        </span>
        <span className="ml-auto truncate text-sm text-muted">{user.email}</span>
        <Button variant="ghost" onClick={logout}>
          Log out
        </Button>
        <Button variant="ghost" onClick={() => setDeleteOpen(true)} className="hover:text-danger">
          Delete account
        </Button>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[300px_1fr] md:overflow-hidden lg:grid-cols-[300px_1fr_380px]">
        <div className="flex min-h-[320px] flex-col border-b border-line bg-paper md:min-h-0 md:border-r md:border-b-0">
          <DocumentsPanel
            onAsk={(q) => setAskRequest({ question: q, nonce: Date.now() })}
            onChanged={onChanged}
            onDocs={onDocs}
          />
        </div>
        <div className="flex min-h-[480px] flex-col bg-paper md:min-h-0">
          <ChatPanel
            onSource={setSource}
            askRequest={askRequest}
            hasReadyDocs={hasReadyDocs}
            refreshKey={refreshKey}
          />
        </div>
        <div
          className={`flex min-h-0 flex-col border-line bg-white lg:border-l ${source ? 'fixed inset-x-0 bottom-0 z-20 h-[60vh] border-t shadow-2xl lg:static lg:h-auto lg:border-t-0 lg:shadow-none' : ''}`}
        >
          <SourcePanel source={source} onClose={() => setSource(null)} />
        </div>
      </main>

      <Dialog
        open={deleteOpen}
        onClose={() => {
          setDeleteOpen(false);
          setPassword('');
          setDeleteError(null);
        }}
        title="Delete your account?"
      >
        <form onSubmit={deleteAccount}>
          <p>
            This permanently deletes your account, every document and version, all extracted text
            and search data, and all conversations. It cannot be undone.
          </p>
          <label htmlFor="confirm-password" className="mt-4 block font-medium">
            Enter your password to confirm
          </label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-md border border-line px-3 py-2"
          />
          {deleteError && (
            <p role="alert" className="mt-2 text-danger">
              {deleteError}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={!password}>
              Delete everything
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
