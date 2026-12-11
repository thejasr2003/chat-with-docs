'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isSignup = mode === 'signup';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: 'POST', json: { email, password } });
      router.replace('/app');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm"
        noValidate
      >
        <Link href="/" className="text-sm font-semibold text-accent">
          DocChat
        </Link>
        <h1 className="mt-2 text-xl font-semibold">
          {isSignup ? 'Create your account' : 'Welcome back'}
        </h1>
        <label className="mt-5 block text-sm font-medium" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm"
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete={isSignup ? 'new-password' : 'current-password'}
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-describedby={isSignup ? 'pw-hint' : undefined}
          className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm"
        />
        {isSignup && (
          <p id="pw-hint" className="mt-1 text-xs text-muted">
            At least 8 characters.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-md bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="mt-5 w-full rounded-md bg-accent py-2 text-sm font-medium text-white hover:bg-accent/90 disabled:bg-accent/50"
        >
          {busy ? 'Please wait…' : isSignup ? 'Sign up' : 'Log in'}
        </button>
        <p className="mt-4 text-center text-sm text-muted">
          {isSignup ? 'Already have an account? ' : 'New here? '}
          <Link
            href={isSignup ? '/login' : '/signup'}
            className="font-medium text-accent underline-offset-2 hover:underline"
          >
            {isSignup ? 'Log in' : 'Create an account'}
          </Link>
        </p>
      </form>
    </main>
  );
}
