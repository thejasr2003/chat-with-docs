import Link from 'next/link';

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold tracking-wide text-accent">DocChat</p>
      <h1 className="mt-3 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
        Ask your documents.
        <br />
        Get answers you can check.
      </h1>
      <p className="mt-5 max-w-xl text-lg text-muted">
        Upload PDFs, notes and reports. Every answer quotes the exact passage, page and version it
        came from, and if your documents don&apos;t say it, DocChat tells you so instead of
        guessing.
      </p>
      <div className="mt-8 flex gap-3">
        <Link
          href="/signup"
          className="rounded-md bg-accent px-5 py-2.5 font-medium text-white hover:bg-accent/90"
        >
          Create an account
        </Link>
        <Link
          href="/login"
          className="rounded-md border border-line bg-white px-5 py-2.5 font-medium hover:bg-paper"
        >
          Log in
        </Link>
      </div>
      <ul className="mt-14 grid gap-4 text-sm text-muted sm:grid-cols-3">
        <li className="rounded-lg border border-line bg-white p-4">
          <strong className="block text-ink">Verified quotes</strong>Each citation is checked
          against your file before you see it.
        </li>
        <li className="rounded-lg border border-line bg-white p-4">
          <strong className="block text-ink">Private by design</strong>Your files are only ever
          searched for you. Delete means deleted.
        </li>
        <li className="rounded-lg border border-line bg-white p-4">
          <strong className="block text-ink">Always the latest</strong>Upload a new version and
          answers switch to it.
        </li>
      </ul>
    </main>
  );
}
