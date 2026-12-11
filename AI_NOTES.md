# AI_NOTES: where the AI (Claude Code) was wrong, and how it was caught

An honest running log, written during the build. Each entry: **what was wrong → how it was
caught → the fix.** Nothing here is invented; small mistakes are included because they are real.

---

### 1. Test schema setup caused a `pg` deprecation warning (concurrent queries on one client)
- **What was wrong:** To run tests in a throwaway schema, I set `search_path` with
  `pool.on('connect', c => c.query('SET search_path ...'))`. That fires a query while `pg` is
  already about to run the caller's query on the same client. It worked by luck of queueing.
- **How it was caught:** The first test run printed `DeprecationWarning: Calling client.query()
  when the client is already executing a query`, which will become an error in pg 9.
- **Fix:** Pass `options: '-c search_path=<schema>,public'` as a connection *startup* parameter
  (`apps/api/src/db/pool.ts`), so the setting exists before any query runs. Because Neon's pooled
  endpoint rejects startup options, tests use the direct endpoint.

### 2. Referenced a table that does not exist (`schema_runs`)
- **What was wrong:** While adding cleanup of stale test schemas, I wrote a query joining a
  `schema_runs` table I had never created, and hid the failure with `.catch(() => [])`. The cleanup
  would have silently done nothing forever.
- **How it was caught:** Self-review of the diff before running it; the swallowed error was the red flag.
- **Fix:** Encode the creation time in the schema name (`test_<epoch>_<rand>`) and drop only those
  older than one hour (`apps/api/test/global-setup.ts`). No hidden `catch`.

### 3. A shell one-liner hung the session for 3 minutes
- **What was wrong:** I used `python - <<EOF ... || node -e ...` as a "fallback" edit. On Windows,
  `python` is the Microsoft Store stub, which waited for input instead of failing.
- **How it was caught:** The command hit the tool timeout.
- **Fix:** Stopped the task and made the edit with a proper file edit. Lesson: do not chain
  interpreters "just in case" on an unfamiliar OS.
