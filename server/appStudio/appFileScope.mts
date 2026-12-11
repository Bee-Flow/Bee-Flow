/**
 * The scope the stored files of an App Studio app are sealed under: the app's own key (security/scopeSeal.mts), the
 * same one that seals its records. Attachments, assets, files a step generates and mailbox attachments all go
 * through `storageStore.uploadSealedFile(key, bytes, type, appFileScope(app))`; the readers open them again.
 */

import type { ScopeTarget } from '../security/scopeSeal.mts';

export function appFileScope(app: { id: string; organizationId?: string | null }): ScopeTarget {
    return { type: 'a', id: app.id, orgId: app.organizationId ?? null };
}
