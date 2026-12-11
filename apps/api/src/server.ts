import { config } from './config';
import { createApp } from './app';
import { log } from './log';

const app = createApp();
app.listen(config.API_PORT, () => {
  log.info('api_listening', { port: config.API_PORT });
});
