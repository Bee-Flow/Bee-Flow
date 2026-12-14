import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const { HttpError } = createRequire(import.meta.url)('../core/http/errors') as typeof import('../core/http/errors.js');

interface Subject { id: string; userId: string; organizationId?: string | null }
interface Grant { principalType: string; principalId: string; role: string }

/** Renames and reordering cannot grant access. Transfers, removals and role changes can. */
export function shareRevision(a: Subject, rows: readonly Grant[]): string {
    const grants = rows.map(s => JSON.stringify([s.principalType, s.principalId, s.role])).sort();
    return createHash('sha256').update(JSON.stringify([a.id, a.userId, a.organizationId, grants])).digest('hex');
}

export function checkShareRevision(a: Subject, rows: readonly Grant[], expected?: string): string {
    const revision = shareRevision(a, rows);
    if (expected !== undefined && expected !== revision) {
        throw new HttpError(409, 'shares_changed', 'Access has changed. Review the current list before saving again.');
    }
    return revision;
}
