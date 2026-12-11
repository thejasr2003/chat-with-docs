import { config } from './config';
import { createApp } from './app';
import { log } from './log';
import { resumeInterrupted } from './ingest/queue';

const app = createApp();
app.listen(config.API_PORT, () => {
  log.info('api_listening', { port: config.API_PORT });
  // Finish any uploads that were mid-processing when the server last stopped.
  resumeInterrupted().catch((err) => log.error('resume_failed', { name: (err as Error).name }));
});
