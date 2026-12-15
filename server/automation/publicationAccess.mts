import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type Row = { kind?: unknown; liveVersion?: unknown; liveDefinition?: unknown };

/**
 * RM-11: a manual LIVE run of an automation without a live copy (not
 * published) would execute the author's working copy, half-finished edits
 * included, as a production run. Somebody who may edit it tests it instead;
 * anybody else is told it is not published yet (409 not_published). A managed
 * automation has its own refusal (definitionForRun: managed_part_not_deployed),
 * and a kind other than 'automation' always runs its working copy.
 */
export function refuseUnpublished(stored: Row | null | undefined, access: { role?: string | null }, isTest: boolean): void {
    if (isTest || (stored?.kind || 'automation') !== 'automation') return;
    if (stored?.liveVersion != null && stored.liveDefinition && typeof stored.liveDefinition === 'object' && !Array.isArray(stored.liveDefinition)) return;
    const { roleSatisfies } = nodeRequire('./access') as { roleSatisfies: (role: unknown, need: string) => boolean };
    // A broken publication must never fall back to a newer working copy.
    if (stored?.liveVersion == null && roleSatisfies(access.role, 'edit')) return;
    const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };
    throw new HttpError(409, 'not_published', 'This automation has not been published yet.');
}
