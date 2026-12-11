// Runs in every test worker before app code is imported: point the app at the run's schema.
import { inject } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.DB_SCHEMA = inject('dbSchema');
