import { config } from '../config';
import { FakeProvider } from './fake';
import { GeminiProvider } from './gemini';
import type { AiProvider } from './provider';

let current: AiProvider | null = null;

/** Tests get the offline fake; everything else gets Gemini. */
export function getAi(): AiProvider {
  if (!current) {
    if (config.NODE_ENV === 'test') current = new FakeProvider();
    else {
      if (!config.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set (see .env.example)');
      current = new GeminiProvider(config.GEMINI_API_KEY);
    }
  }
  return current;
}

export function setAi(provider: AiProvider) {
  current = provider;
}
