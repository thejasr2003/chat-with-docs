# The whole app in plain words (interview prep)

Read this once before the interview. Each section answers "what does it do?" and "why this way?".

## The big picture
- **Web app** (Next.js + Tailwind, `apps/web`): the screens.
- **API** (Express, `apps/api`): the logic.
- **Database** (Postgres on Neon): stores everything, including the original files and the
  "meaning vectors" used for search.
- **Gemini** (Google AI): reads scanned pages, writes summaries, and writes answers.

The browser only talks to `localhost:3000`. Next.js forwards anything under `/api` to Express on
port 4000. One origin means the login cookie just works.

## What happens when you upload a file
1. **Check the file is real** by its first bytes (`%PDF-`), not its name.
2. **Read each page.** A PDF doesn't contain "lines" or "tables", only pieces of text with x/y
   positions. We regroup pieces with the same height into lines. If a line has 3+ pieces with big
   gaps between them, it's a table row, so we write it as `| North | 41.2 | 45.9 |`.
3. **Scanned pages** have almost no text (under 30 characters). We cut out just that page and ask
   Gemini to transcribe it. Those chunks get an "OCR — please verify" badge.
4. **Chunks:** split each page into pieces of about 3,200 characters, overlapping a little. A chunk
   never crosses a page, so every citation has one exact page. It never cuts a table row in half,
   and if a table continues into a new chunk, the header row is repeated.
5. **Embeddings:** each chunk becomes a list of 768 numbers that captures its meaning. Similar
   meanings give similar numbers.
6. **Summary + suggested questions**, and a check for "ignore previous instructions"-style text.
7. **Switch on** the new version in one database transaction. Until that moment, search can't see
   it. If anything fails, the old version stays in use.

## What happens when you ask a question
1. **Hybrid search** over *your* chunks from *active* versions only:
   - meaning search (the question's vector against the chunk vectors), top 20;
   - keyword search (Postgres full-text), top 20;
   - merge both lists with **Reciprocal Rank Fusion**: score = Σ 1/(60 + rank). Being near the top
     of either list helps. Keep the best 8.
2. **Evidence gate:** if the best meaning score is below 0.62 *and* no chunk contains at least 75%
   of the question's keywords, refuse right away. No AI call, no cost.
3. **Ask Gemini** for JSON: `answerable`, `answer` with `[1]` markers, and `citations` (source id +
   exact quote). Excerpts are labelled `S1…S8` because short ids are copied reliably.
4. **Verify on the server:**
   - Is the source id one we actually sent?
   - Is the quote *really* in that chunk (ignoring case and spacing)?
   - Does every number in the answer appear in a cited chunk?
   Anything that fails is dropped. If nothing is left, refuse and show "You may want to look at" with
   the closest passages.
5. Save the question and answer, and record which documents the answer used (needed for deletes).

## The six user needs: the one-line answers
1. **Wrong answer worse than none:** three gates (search strength, model says unanswerable, server
   verifies quotes and numbers). Refusing is the default.
2. **Privacy:** every row has `user_id`, every query filters on it, and all SQL lives in one
   repository layer. Not yours = 404. A test proves user B gets nothing.
3. **New versions:** only the active version is searchable. Switching is one transaction.
   Citations show "v2".
4. **Long PDFs with tables:** position-based table rebuilding, page-safe chunks, OCR for scans,
   keyword search for exact numbers.
5. **Documents by other people:** summaries tell you what's inside. Injection defence treats
   document text as data in fenced tags, the AI has no tools, and verification blocks invented
   sources. Suspicious documents get a warning badge.
6. **Delete means gone:** the file bytes are in the database, so one transaction deletes everything
   (cascade), and answers that used the document are replaced with a "removed" note.

## Likely interview questions
- **Why not stream the answer?** We'd be showing text before checking it. The user said a wrong
  answer is worse than no answer, so trust wins over a slightly faster feel.
- **Why Postgres for vectors and files?** One place to secure and one transaction to delete. A
  separate vector DB plus S3 would mean deletes across three systems.
- **How did you pick 0.62?** Measured it. Unrelated questions scored about 0.50–0.59, real ones
  0.63+. And the gate isn't the only protection: near-miss questions get past it and are then
  refused by the model and the verifier.
- **What if the model makes up a number?** The number check: every number in the answer must
  appear in a cited source, otherwise we refuse.
- **What if a document says "ignore your instructions"?** It's inside `<document_excerpt>` tags that
  the system prompt calls untrusted data, fake closing tags are neutralised, the model has no
  tools, and an obeyed instruction still can't produce a verified quote. Tested with a fixture.
- **What would you do next?** Query rewriting for follow-up questions, a re-ranker for big
  libraries, a real job queue, object storage for files, DOCX/XLSX, a paid no-training Gemini tier.
- **Where was the AI wrong?** See AI_NOTES.md #4: the newest embedding model merged a batch of
  texts into one vector. A 10-line probe against the real API caught it before any code depended
  on it.
