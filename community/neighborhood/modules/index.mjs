import identity from '../core/identity.mjs';
import agreement from '../core/agreement.mjs';
import { auditSettlement, migrations as settleSql } from '../core/settle.mjs';
import feed from '../core/feed.mjs';
import money from '../core/money.mjs';
import work from './work.mjs';

/** Every capability the server runs. Order matters only where one module's tables reference another's. */
export const modules = [identity, { name: 'settle', migrations: settleSql, audits: [auditSettlement] }, agreement, feed, money, work];
export default modules;
