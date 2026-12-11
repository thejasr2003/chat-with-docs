// In-process job queue for ingestion. Status lives in the database, so the UI can poll it and
// interrupted jobs are resumed on restart (file bytes are in the DB too).
// Trade-off: fine for one server; with several servers this would become a real queue
// (e.g. pg-boss or SQS). Documented in the README.
import { log } from '../log';
import { listInterruptedVersions } from '../repos/documents';
import { processVersion } from './pipeline';

const CONCURRENCY = 2;
const queue: { userId: string; versionId: string }[] = [];
let running = 0;
let idleWaiters: (() => void)[] = [];

export function enqueue(userId: string, versionId: string) {
  queue.push({ userId, versionId });
  pump();
}

function pump() {
  while (running < CONCURRENCY && queue.length > 0) {
    const job = queue.shift()!;
    running++;
    processVersion(job.userId, job.versionId)
      .catch((err) =>
        log.error('job_crashed', { versionId: job.versionId, name: (err as Error).name }),
      )
      .finally(() => {
        running--;
        pump();
        if (running === 0 && queue.length === 0) {
          idleWaiters.forEach((resolve) => resolve());
          idleWaiters = [];
        }
      });
  }
}

/** Resolves when no ingestion work is pending (used by tests and the eval). */
export function whenIdle(): Promise<void> {
  if (running === 0 && queue.length === 0) return Promise.resolve();
  return new Promise((resolve) => idleWaiters.push(resolve));
}

export async function resumeInterrupted() {
  const jobs = await listInterruptedVersions();
  if (jobs.length) log.info('resuming_jobs', { count: jobs.length });
  for (const j of jobs) enqueue(j.userId, j.versionId);
}
