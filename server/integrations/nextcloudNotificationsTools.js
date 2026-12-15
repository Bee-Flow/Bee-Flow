// @typecheck
/**
 * Nextcloud Notifications Tools — list / dismiss / send notifications via
 * the OCS Notifications API.
 *
 * Read & dismiss: /ocs/v2.php/apps/notifications/api/v2/notifications
 * Send (admin):    /ocs/v2.php/apps/notifications/api/v2/admin_notifications/{userId}
 *
 * The send endpoint is admin-only on Nextcloud's side — non-admin sessions
 * receive 403/404. Auth handled by ./nextcloudClient.
 */

const ncClient = require('./nextcloudClient');
const { nextcloudHttpError } = require('./nextcloudHttpError');
const { nextcloudFeedId } = require('../core/integrations/nextcloudFeedId.mts');
const { mapWithConcurrency } = require('../utils/concurrencyUtil');

const NEXTCLOUD_NOTIFICATIONS_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'nextcloud_notifications_list',
            description: 'List the user\'s pending Nextcloud notifications (subject, message, app, datetime, action links).',
            parameters: {
                type: 'object',
                properties: {
                    afterId: { type: 'integer', minimum: 0, description: 'If set, return pending notifications after this ID, oldest first.' },
                    limit: { type: 'integer', description: 'Max notifications (default 50, max 200).' }
                }
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_notifications_dismiss',
            description: 'Dismiss a single notification by id. The user has approved this dismissal.',
            parameters: {
                type: 'object',
                properties: {
                    id: { type: 'integer', description: 'Notification id (from list).' }
                },
                required: ['id']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_notifications_dismiss_all',
            description: 'Dismiss every pending notification for the current user. Always confirm with the user before calling — this clears the entire inbox.',
            parameters: { type: 'object', properties: {} }
        }
    },
    {
        type: 'function',
        function: {
            name: 'nextcloud_notifications_send',
            description: 'Send a notification to a Nextcloud user (admin only — Nextcloud rejects this from non-admin sessions). If userId is omitted, the notification is sent to the currently connected Nextcloud user (i.e. the owner of the app password / OAuth session). The user has approved this — go ahead and send it.',
            parameters: {
                type: 'object',
                properties: {
                    userId: { type: 'string', description: 'Optional Nextcloud user id (uid) to notify, e.g. "alice". Defaults to the connected user (yourself) when omitted — use that for "send me a test notification".' },
                    shortMessage: { type: 'string', description: 'Headline shown on the bell icon. Max 255 characters.' },
                    longMessage: { type: 'string', description: 'Optional body text. Max 4000 characters.' }
                },
                required: ['shortMessage']
            }
        }
    }
];

const SHORT_MESSAGE_MAX = 255;
const LONG_MESSAGE_MAX = 4000;

// Nextcloud 33's Handler::get returns only the newest 25 pending items.
// EndpointController::confirmIdsForUser checks up to 200 IDs for this user.
const LIST_WINDOW = 25;
const CONFIRM_LIMIT = 200;
const OCS_HEADERS = { Accept: 'application/json', 'OCS-APIRequest': 'true' };

/**
 * @typedef {{ api: string, ncFetch: import('./nextcloudClient.types').NcAuth['fetch'] }} NotificationSource
 * @typedef {{ rows: NcNotification[], scannedThrough?: number }} NotificationPage
 */

/** Recheck only IDs that Nextcloud has confirmed belong to this account.
 * A 404 means dismissal between reads (null). Any other failure invalidates
 * the entire page (undefined).
 * @param {NotificationSource} source
 * @param {number} id
 * @returns {Promise<NcNotification | null | undefined>}
 */
async function readPending({ api, ncFetch }, id) {
    const res = await ncFetch(`${api}/${id}?format=json`, { headers: OCS_HEADERS });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    const { ocs } = await readJsonSafe(res) || {};
    if (ocs?.meta?.status === 'failure' || nextcloudFeedId(ocs?.data?.notification_id) !== id) return undefined;
    return { ...ocs.data, notification_id: id };
}

/**
 * Advance through one bounded range per poll. IDs are instance-wide, so a
 * large gap can be empty for the current account. A failed check leaves the
 * cursor untouched and the next tick retries the same range.
 * @param {NotificationSource} source
 * @param {number} after
 * @param {NcNotification[]} recent
 * @param {number} limit
 * @returns {Promise<NotificationPage | null>}
 */
async function recoverPending(source, after, recent, limit) {
    const gap = recent[0].notification_id - after - 1;
    const ids = Array.from({ length: Math.min(gap, CONFIRM_LIMIT) }, (_, i) => after + i + 1);
    const res = await source.ncFetch(`${source.api}/exists?format=json`, {
        method: 'POST', headers: { ...OCS_HEADERS, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
    });
    if (!res.ok) return null;
    const { ocs } = await readJsonSafe(res) || {};
    if (ocs?.meta?.status === 'failure' || !Array.isArray(ocs?.data)) return null;
    const confirmed = new Set();
    for (const raw of ocs.data) {
        const id = nextcloudFeedId(raw);
        if (id == null || !ids.includes(id)) return null;
        confirmed.add(id);
    }
    const selected = ids.filter(id => confirmed.has(id)).slice(0, Math.min(limit, LIST_WINDOW));
    const older = await mapWithConcurrency(selected, 4, id => readPending(source, id));
    if (older.includes(undefined)) return null;
    const rows = older.filter(n => n != null);
    if (selected.length < confirmed.size) return { rows, scannedThrough: selected.at(-1) };
    if (ids.length < gap) return { rows, scannedThrough: ids.at(-1) };
    return { rows: [...rows, ...recent].slice(0, limit) };
}

/** Keep ordinary listing and first activation in server order. On catch-up,
 * apply the limit oldest first, including any rows behind a full window.
 * @param {NcNotification[]} items
 * @param {number | undefined} after
 * @param {number} limit
 * @param {NotificationSource} source
 * @returns {Promise<NotificationPage | null>}
 */
async function notificationPage(items, after, limit, source) {
    if (after == null) return { rows: items.slice(0, limit) };
    if (!Number.isSafeInteger(after) || after < 0) return null;
    const unique = new Map();
    let overlaps = false;
    for (const item of items) {
        const id = nextcloudFeedId(item?.notification_id);
        if (id == null) return null;
        if (id <= after) overlaps = true;
        else unique.set(id, { ...item, notification_id: id });
    }
    const fresh = [...unique.values()].sort((a, b) => a.notification_id - b.notification_id);
    if (!overlaps && fresh.length >= LIST_WINDOW && fresh[0].notification_id > after + 1) {
        return recoverPending(source, after, fresh, limit);
    }
    return { rows: fresh.slice(0, limit) };
}

async function readJsonSafe(res) {
    const text = await res.text().catch(() => '');
    try { return JSON.parse(text); } catch { return text; }
}

/**
 * 1..200; a missing or non-numeric limit is the default 50.
 * @param {string | null} raw
 */
function clampLimit(raw) {
    const n = raw == null || raw === '' ? NaN : Math.floor(Number(raw));
    return Math.min(Math.max(Number.isFinite(n) ? n : 50, 1), 200);
}

/**
 * @param {string} baseUrl
 */
function notificationsApi(baseUrl) {
    return `${baseUrl}/ocs/v2.php/apps/notifications/api/v2/notifications`;
}

/**
 * @param {string} toolName
 * @param {string} userId
 */
async function executeNextcloudNotificationsTool(toolName, args, userId, session) {
    const ctx = await ncClient.resolveAuth(session, userId);
    const { baseUrl, fetch: ncFetch, authError, uid: connectedUid } = ctx;
    const api = notificationsApi(baseUrl);

    switch (toolName) {
        case 'nextcloud_notifications_list': {
            // limit 0 (or a non-number) is not "everything": 0 clamps to 1, a non-number is the default.
            const limit = clampLimit(args.limit);
            const res = await ncFetch(`${api}?format=json`, { headers: OCS_HEADERS });
            // EndpointController returns 204 when no app has a notifier.
            if (res.status === 204) return { count: 0, notifications: [] };
            if (!res.ok) return nextcloudHttpError(res, { authError, what: 'notification list', app: 'Notifications' });
            const data = await readJsonSafe(res);
            if (data?.ocs?.meta?.status === 'failure' || !Array.isArray(data?.ocs?.data)) {
                return { error: 'Invalid Nextcloud notifications response' };
            }
            const page = await notificationPage(data.ocs.data, args.afterId, limit, { api, ncFetch });
            if (!page) return { error: 'Could not verify the Nextcloud notification page' };
            const mapped = page.rows.map(n => ({
                id: n.notification_id,
                app: n.app,
                user: n.user,
                datetime: n.datetime,
                objectType: n.object_type,
                objectId: n.object_id,
                subject: n.subject,
                message: n.message,
                link: n.link,
                icon: n.icon,
                actions: (n.actions || []).map(a => ({ label: a.label, link: a.link, type: a.type, primary: a.primary })),
            }));
            const result = { count: mapped.length, notifications: mapped };
            return page.scannedThrough == null ? result : { ...result, scannedThrough: page.scannedThrough };
        }

        case 'nextcloud_notifications_dismiss': {
            if (!args.id) return { error: 'id is required' };
            // Nextcloud answers a DELETE of an unknown id with success, so look it up first.
            const probe = await ncFetch(`${api}/${encodeURIComponent(args.id)}?format=json`, {
                headers: { 'Accept': 'application/json', 'OCS-APIRequest': 'true' },
            });
            if (probe.status === 404) return { error: `Notification not found or already dismissed: ${args.id}` };
            if (!probe.ok) return nextcloudHttpError(probe, { authError, what: 'notification lookup', app: 'Notifications' });
            const res = await ncFetch(`${api}/${encodeURIComponent(args.id)}?format=json`, {
                method: 'DELETE',
                headers: { 'Accept': 'application/json', 'OCS-APIRequest': 'true' },
            });
            if (res.status === 404) return { error: `Notification not found or already dismissed: ${args.id}` };
            if (!res.ok) return nextcloudHttpError(res, { authError, what: 'notification dismiss', app: 'Notifications' });
            return { success: true, id: args.id };
        }

        case 'nextcloud_notifications_dismiss_all': {
            const res = await ncFetch(`${api}?format=json`, {
                method: 'DELETE',
                headers: { 'Accept': 'application/json', 'OCS-APIRequest': 'true' },
            });
            if (res.status === 401) return { error: authError };
            if (!res.ok) return { error: `Dismiss-all failed (${res.status})` };
            return { success: true };
        }

        case 'nextcloud_notifications_send': {
            // Default to the connected Nextcloud user — same uid the rest of
            // the integration uses for /remote.php/dav paths. This makes
            // "send me a test notification" work without the LLM having to
            // guess at the user's exact uid (which can differ from email
            // prefix or display name).
            const targetUid = String(args.userId || connectedUid || '').trim();
            const sendingToSelf = !args.userId || String(args.userId).trim() === connectedUid;
            const shortMessage = String(args.shortMessage || '').trim();
            const longMessage = args.longMessage != null ? String(args.longMessage) : '';
            if (!targetUid) return { error: 'Could not determine target user — pass userId explicitly.' };
            if (!shortMessage) return { error: 'shortMessage is required' };
            if (shortMessage.length > SHORT_MESSAGE_MAX) {
                return { error: `shortMessage exceeds ${SHORT_MESSAGE_MAX} characters (got ${shortMessage.length}).` };
            }
            if (longMessage.length > LONG_MESSAGE_MAX) {
                return { error: `longMessage exceeds ${LONG_MESSAGE_MAX} characters (got ${longMessage.length}).` };
            }
            const url = `${baseUrl}/ocs/v2.php/apps/notifications/api/v2/admin_notifications/${encodeURIComponent(targetUid)}?format=json`;
            const body = new URLSearchParams({ shortMessage });
            if (longMessage) body.set('longMessage', longMessage);
            const res = await ncFetch(url, {
                method: 'POST',
                headers: {
                    'Accept': 'application/json',
                    'OCS-APIRequest': 'true',
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: body.toString(),
            });
            if (res.status === 401) return { error: authError };
            if (res.status === 403) {
                return { error: `Sending Nextcloud notifications requires admin privileges. Your connected account "${connectedUid}" doesn't have them on this Nextcloud server, so this endpoint is unavailable to you.` };
            }
            if (res.status === 404) {
                return {
                    error: sendingToSelf
                        ? `Nextcloud rejected the send (404). Most likely cause: your account "${connectedUid}" is not an admin, so the admin_notifications endpoint is hidden. Ask a Nextcloud admin to grant you admin rights, or use this tool from an admin account.`
                        : `User "${targetUid}" not found, or your account "${connectedUid}" lacks admin rights to notify them.`,
                };
            }
            if (!res.ok) {
                const detail = await readJsonSafe(res);
                return { error: `Send failed (${res.status})`, detail };
            }
            return {
                success: true,
                userId: targetUid,
                sentToSelf: sendingToSelf,
                shortMessage,
                longMessage: longMessage || null,
            };
        }

        default:
            return { error: `Unknown Nextcloud notifications tool: ${toolName}` };
    }
}

/**
 * @param {string} toolName
 */
function isNextcloudNotificationsTool(toolName) {
    return typeof toolName === 'string' && toolName.startsWith('nextcloud_notifications_');
}

module.exports = {
    NEXTCLOUD_NOTIFICATIONS_TOOLS,
    executeNextcloudNotificationsTool,
    isNextcloudNotificationsTool,
};

/**
 * One entry of the Notifications OCS v2 answer.
 * @typedef {{ notification_id: number, app?: string, user?: string, datetime?: string, object_type?: string, object_id?: string, subject?: string, message?: string, link?: string, icon?: string, actions?: Array<{ label?: string, link?: string, type?: string, primary?: boolean }> }} NcNotification
 */
