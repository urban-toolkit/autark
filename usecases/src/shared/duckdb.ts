import type { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';

export function initializeUseCaseDb(db: Pick<AutkDb, 'init'>): Promise<void> {
    return db.init({ duckdbBundles });
}
