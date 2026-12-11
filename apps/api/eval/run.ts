// npm run eval: end-to-end quality check with the REAL Gemini models.
// Ingests the fixtures into a throwaway schema, asks every question in eval/questions.ts,
// scores the responses and prints a table. Writes eval/results.md for the README.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Isolated schema: the eval never touches real users' data. Must be set before config loads.
const schema = `eval_${Date.now()}`;
process.env.DB_SCHEMA = schema;

const { config } = await import('../src/config');
const { pool } = await import('../src/db/pool');
const { runMigrations } = await import('../src/db/migrate');
const { createUser } = await import('../src/repos/users');
const { addVersion, createDocumentWithVersion } = await import('../src/repos/documents');
const { processVersion } = await import('../src/ingest/pipeline');
const { answerQuestion } = await import('../src/rag/answer');
const { detectFileKind } = await import('../src/ingest/filetype');
const { CASES } = await import('./questions');

const FIX = path.resolve(import.meta.dirname, '../../../fixtures');

if (!config.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is not set; the eval needs the real model.');
  process.exit(1);
}

async function ingest(userId: string, rel: string, documentId?: string) {
  const bytes = fs.readFileSync(path.join(FIX, rel));
  const filename = path.basename(rel);
  const kind = detectFileKind(bytes, filename)!;
  const file = {
    filename,
    mime: kind.mime,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
    bytes,
  };
  const title = filename.replace(/\.(pdf|txt|md)$/i, '');
  const created = documentId
    ? await addVersion(userId, documentId, file)
    : await createDocumentWithVersion(userId, title, file, { forceNew: true });
  if (!created || 'possibleMatch' in created) throw new Error(`could not create ${rel}`);
  await processVersion(userId, created.versionId);
  const v = await pool.query(`SELECT status, error FROM document_versions WHERE id = $1`, [
    created.versionId,
  ]);
  if (v.rows[0].status !== 'ready') throw new Error(`${rel} failed: ${v.rows[0].error}`);
  return created.documentId;
}

const pad = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));

try {
  // Remove schemas left by an interrupted earlier run (e.g. network drop). Evals do not run in parallel.
  const stale = await pool.query<{ nspname: string }>(
    `SELECT nspname FROM pg_namespace WHERE nspname LIKE 'eval\\_%' AND nspname <> $1`,
    [schema],
  );
  for (const { nspname } of stale.rows) await pool.query(`DROP SCHEMA ${nspname} CASCADE`);
  await pool.query(`CREATE SCHEMA ${schema}`);
  await runMigrations(pool);
  const user = (await createUser(`eval-${Date.now()}@example.com`, 'x'))!;

  console.log(
    `Models: answers=${config.GEMINI_CHAT_MODEL} fast=${config.GEMINI_FAST_MODEL} ocr=${config.GEMINI_OCR_MODEL} embed=${config.GEMINI_EMBED_MODEL}`,
  );
  console.log(`MIN_SIMILARITY=${config.MIN_SIMILARITY}\nIngesting fixtures…`);
  const t0 = Date.now();
  await ingest(user.id, 'annual-report-tables.pdf');
  await ingest(user.id, 'inspection-scanned.pdf');
  await ingest(user.id, 'injection.txt');
  await ingest(user.id, 'campus-proposal.pdf');
  const policy = await ingest(user.id, 'versions/v1/returns-policy.pdf');
  await ingest(user.id, 'versions/v2/returns-policy.pdf', policy);
  const flag = await pool.query(
    `SELECT injection_flag FROM documents WHERE user_id = $1 AND title = 'injection'`,
    [user.id],
  );
  console.log(
    `Ingested in ${((Date.now() - t0) / 1000).toFixed(1)}s. Injection doc flagged: ${flag.rows[0].injection_flag}\n`,
  );

  const rows: {
    id: string;
    cat: string;
    ok: boolean;
    status: string;
    why: string;
    ms: number;
    sim: number;
    cov: number;
  }[] = [];
  // Free-tier Gemini allows ~15 requests per minute per model; pace the questions to stay under it.
  const pause = Number(process.env.EVAL_DELAY_MS ?? 8000);
  for (const [i, c] of CASES.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, pause));
    const started = Date.now();
    const r = await answerQuestion(user.id, c.question, c.history ?? []);
    const ms = Date.now() - started;
    const problems: string[] = [];
    const text = r.content.toLowerCase();
    if (c.expect === 'chat') {
      if (r.kind !== 'smalltalk') problems.push(`not treated as small talk (${r.status})`);
      if (r.citations.length > 0 || /\d/.test(r.content)) problems.push('small talk stated facts');
    } else if (c.expect === 'refuse') {
      if (r.kind === 'smalltalk') problems.push('treated as small talk');
      if (r.status !== 'refused' && r.kind !== 'smalltalk')
        problems.push('answered but should refuse');
    } else {
      if (r.status !== 'ok') problems.push(`refused (${r.reason})`);
      for (const s of c.mustInclude ?? [])
        if (!text.includes(s.toLowerCase())) problems.push(`missing "${s}"`);
      if (c.cite && r.status === 'ok') {
        const hit = r.citations.some(
          (x) =>
            x.documentTitle === c.cite!.title &&
            (c.cite!.page === undefined || x.page === c.cite!.page) &&
            (c.cite!.version === undefined || x.versionNo === c.cite!.version) &&
            (c.cite!.ocr === undefined || x.isOcr === c.cite!.ocr),
        );
        if (!hit) problems.push('wrong citation');
      }
    }
    for (const s of c.mustNotInclude ?? [])
      if (text.includes(s.toLowerCase())) problems.push(`contains "${s}"`);
    rows.push({
      id: c.id,
      cat: c.category,
      ok: problems.length === 0,
      status:
        r.kind === 'smalltalk'
          ? 'small talk'
          : r.status === 'ok'
            ? 'answered'
            : `refused:${r.reason}`,
      why: problems.join('; '),
      ms,
      sim: r.evidence?.bestSimilarity ?? 0,
      cov: r.evidence?.bestCoverage ?? 0,
    });
    const last = rows.at(-1)!;
    console.log(
      `${last.ok ? 'PASS' : 'FAIL'}  ${pad(c.id, 3)} ${pad(c.category, 9)} ${pad(c.question, 62)} ${pad(last.status, 28)} sim=${last.sim.toFixed(2)} ${(ms / 1000).toFixed(1)}s ${last.why}`,
    );
  }

  // Summary by category
  const cats = [...new Set(rows.map((r) => r.cat))];
  const lines = [
    `| Category | Passed |`,
    `|---|---|`,
    ...cats.map((cat) => {
      const rs = rows.filter((r) => r.cat === cat);
      return `| ${cat} | ${rs.filter((r) => r.ok).length}/${rs.length} |`;
    }),
    `| **Total** | **${rows.filter((r) => r.ok).length}/${rows.length}** |`,
  ];
  const answeredSims = rows.filter((r) => r.status === 'answered').map((r) => r.sim);
  const refusedSims = rows
    .filter(
      (r) =>
        r.status.startsWith('refused') && CASES.find((c) => c.id === r.id)!.expect === 'refuse',
    )
    .map((r) => r.sim);
  const median = (xs: number[]) =>
    xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]! : 0;
  const detail = [
    `| # | Category | Question | Result | Best similarity | Time |`,
    `|---|---|---|---|---|---|`,
    ...rows.map((r) => {
      const q = CASES.find((c) => c.id === r.id)!.question;
      return `| ${r.id} | ${r.cat} | ${q} | ${r.ok ? '✅' : '❌'} ${r.status}${r.why ? ` (${r.why})` : ''} | ${r.sim.toFixed(2)} | ${(r.ms / 1000).toFixed(1)}s |`;
    }),
  ];
  const md = [
    `Run on ${new Date().toISOString().slice(0, 10)} with \`${config.GEMINI_CHAT_MODEL}\` (answers), \`${config.GEMINI_FAST_MODEL}\` (understand step, summaries), \`${config.GEMINI_OCR_MODEL}\` (OCR), \`${config.GEMINI_EMBED_MODEL}\` (embeddings), MIN_SIMILARITY=${config.MIN_SIMILARITY}.`,
    '',
    ...lines,
    '',
    `Similarity margin: answered questions min ${Math.min(...answeredSims).toFixed(2)} / median ${median(answeredSims).toFixed(2)}; must-refuse questions max ${Math.max(0, ...refusedSims).toFixed(2)}.`,
    '',
    ...detail,
  ].join('\n');
  fs.writeFileSync(path.join(import.meta.dirname, 'results.md'), `${md}\n`);
  console.log(`\n${lines.join('\n')}\n`);
  console.log(md.split('\n')[4 + lines.length] ?? '');
  console.log('Wrote apps/api/eval/results.md');
  process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
} finally {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
}
