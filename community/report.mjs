import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.mjs';
import { report } from './lib/report.mjs';
const path = fileURLToPath(new URL('data/community.sqlite', import.meta.url));
if (!existsSync(path)) throw new Error('Run the community simulation first.');
const store = new Store(path, {});
try {
  console.log(JSON.stringify(report(store), null, 2));
} finally {
  store.close();
}
