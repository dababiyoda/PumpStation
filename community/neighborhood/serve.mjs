#!/usr/bin/env node
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Engine } from './core/engine.mjs';
import { serve } from './core/http.mjs';
import modules from './modules/index.mjs';

const port = Number(process.env.PORT ?? 4318);
export const DB = process.env.PS_DB ?? join(homedir(), '.pumpstation', 'neighborhood.db');
if (import.meta.url === `file://${process.argv[1]}`) {
  mkdirSync(dirname(DB), { recursive: true, mode: 0o700 });
  const engine = new Engine({ path: DB, modules, origin: `http://localhost:${port}` });
  const server = await serve(engine, { port });
  console.log(`PumpStation Neighborhood: ${server.url}\nTest money only. Nothing here touches a bank, a chain or another person's phone.\nDatabase: ${DB}`);
  const stop = async () => {
    await server.close();
    engine.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
