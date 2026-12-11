/**
 * Whether a connector sync may run as the app's owner right now. A sync reads the owner's upstream
 * account and writes as the owner, whoever caused it (a schedule, a viewer opening the app, the
 * owner's own "Refresh now"), so it asks what an unattended run asks (triggers/unattendedIdentity.mts
 * rules 2 and 3), read fresh every run:
 *
 *   - the owner's account exists and is active: a deactivated or erased owner's connectors do not sync;
 *   - the owner still has App Studio (licence and module).
 *
 * Answers null when it may run, or the refusal (`owner_inactive`, `capability_off`) the sync
 * records as its error, so the editor says why the table stopped filling.
 */

import { createRequire } from 'node:module';
import type { UnattendedDeps } from './triggers/unattendedIdentity.mts';

const nodeRequire = createRequire(import.meta.url);

export type OwnerRefusal = { code: 'owner_inactive' | 'capability_off'; message: string };
type OwnerDeps = Pick<UnattendedDeps, 'getUser' | 'isActiveAccount' | 'hasAppStudio'>;

const readers = (): OwnerDeps => (nodeRequire('./triggers/unattendedIdentity.mts') as { unattendedReaders: () => OwnerDeps }).unattendedReaders();

export async function ownerRefusal(app: { userId: string; organizationId?: string | null }, given: Partial<OwnerDeps> = {}): Promise<OwnerRefusal | null> {
    const deps = { ...(given.getUser && given.isActiveAccount && given.hasAppStudio ? {} : readers()), ...given } as OwnerDeps;
    const owner = await deps.getUser(app.userId);
    if (!owner || !deps.isActiveAccount(owner)) {
        return { code: 'owner_inactive', message: 'The account that owns the app is not active, so its connectors do not sync.' };
    }
    if (!(await deps.hasAppStudio({ userId: owner.id, orgId: app.organizationId || null }))) {
        return { code: 'capability_off', message: 'App Studio is not available to the owner of this app right now, so its connectors do not sync.' };
    }
    return null;
}
