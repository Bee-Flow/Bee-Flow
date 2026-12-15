/**
 * The notification and its execution may be minutes apart and on different
 * replicas. Read the current resource selections at admission, independently
 * of the short-lived per-tool cache. A failed read has to throw so the queue
 * can retry it. A revoked grant is a definitive refusal.
 */
import { createRequire } from 'node:module';
import { appsForEvent } from '../triggerSources/eventGrants.mts';

const nodeRequire = createRequire(import.meta.url);
interface Scope { mode: string; selected?: Set<string> | null }
type Selections = Record<string, Scope>;
type Data = Record<string, unknown>;
type Owner = { userId: string; organizationId?: string | null; session: unknown };
const resourceKeys = new Map([
    ['nextcloud-mail', 'accountId'], ['nextcloud-talk', 'roomToken'],
    ['nextcloud-forms', 'formId'], ['nextcloud-tables', 'tableId'], ['nextcloud-deck', 'boardId'],
]);

export async function readDeliveryScope(owner: Owner): Promise<Selections> {
    const { userId, organizationId, session } = owner;
    const { resolveScopeOrg } = nodeRequire('../../core/integrations/ncScopeOrg.js');
    const orgId = await resolveScopeOrg({ orgId: organizationId, userId, session });
    return nodeRequire('../../core/integrations/ncScope.js').resolveNcScope({ orgId, userId });
}

function selectedFile(entry: Scope, payload: Data) {
    if (!entry.selected) return false;
    const { pathAllowed } = nodeRequire('../../core/integrations/ncScopeFilter.js');
    const path = payload.path ?? payload.objectName;
    if (!pathAllowed(entry.selected, path)) return false;
    if (payload.oldPath && !pathAllowed(entry.selected, payload.oldPath)) return false;
    if (payload.objectName && payload.objectName !== path) return false;
    // A poll predating a restriction may still carry the old unredacted
    // text of a rename. A fresh restricted poll carries only the visible path.
    if (payload.raw && typeof payload.raw === 'object') {
        const row = payload.raw as Data;
        if (row.objectName !== path || (row.subject && row.subject !== path) || row.message || row.link) return false;
    }
    return true;
}

function resourceAllowed(app: string, entry: Scope | undefined, data: Data): boolean {
    if (!entry || entry.mode === 'off') return false;
    if (entry.mode === 'all') return true;
    if (entry.mode !== 'selected' || !entry.selected) return false;
    if (app === 'nextcloud') return selectedFile(entry, data);
    const key = resourceKeys.get(app);
    const value = app === 'nextcloud-calendar' ? data.calendarUri ?? data.calendarId : key && data[key];
    return (typeof value === 'string' || typeof value === 'number') && entry.selected.has(String(value));
}

export function authorisedDelivery(scopes: Selections, event: string, payload: unknown): boolean {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    const data = payload as Data;
    const app = appsForEvent('nextcloud', event)?.[0];
    if (!app || !resourceAllowed(app, scopes[app], data)) return false;
    if (event !== 'activity.new') return true;
    const row = data.raw as Data | undefined;
    const file = row?.objectType === 'files' || /^(file_|files$|share|remote_share)/i.test(String(data.type));
    return !file || resourceAllowed('nextcloud', scopes.nextcloud, data);
}
