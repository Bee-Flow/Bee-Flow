/**
 * Who can read a meeting note through the people it is shared with
 * (`shared_with`: the attendees an import found, or the people the owner
 * chose), told the way the screen needs it:
 *
 *   describeAudience   the names behind `sharedWith` for the owner; for anyone
 *                      else only who shared it, and whether they are one of
 *                      the people (no list of colleagues, no e-mail address)
 *   cleanSharedWith    the ids an owner may write: active members of the
 *                      note's own organisation (or already on the note),
 *                      never the owner, at most 50
 *   notifySharedWith   a bell notification for each person newly added,
 *                      in their own language; best-effort
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log.js') as { warn: (message: string) => void };

/** The most people one note is shared with (the same cap the imports use). */
export const MAX_SHARED_WITH = 50;

export interface Person { id: string; name: string }

export interface AudienceDeps {
    /** Active members of `orgId` among `ids`, with a display name (never an e-mail address). */
    namesByIds(orgId: string, ids: readonly string[]): Promise<Person[]>;
}

export interface AudienceNote {
    isOwner?: boolean;
    ownerId?: string | null;
    organizationId?: string | null;
    sharedWith?: unknown[];
}

export interface AudienceView {
    /** Owner only: the people the note is shared with, by name. */
    sharedWithPeople?: Person[];
    /** Everyone else: who shared it with them. */
    sharedBy?: { name: string } | null;
    /** Everyone else: the viewer is one of the people it is shared with. */
    sharedWithYou?: boolean;
    /** Owner: the ids; everyone else: nothing (no list of colleagues). */
    sharedWith: string[];
}

function idsOf(list: unknown): string[] {
    return Array.isArray(list) ? [...new Set(list.map((v) => String(v ?? '')).filter(Boolean))] : [];
}

export async function describeAudience(note: AudienceNote, viewerId: string, deps: AudienceDeps): Promise<AudienceView> {
    const ids = idsOf(note.sharedWith);
    const orgId = note.organizationId || '';
    if (note.isOwner) {
        if (!ids.length || !orgId) return { sharedWith: ids, sharedWithPeople: [] };
        const found = await deps.namesByIds(orgId, ids);
        const byId = new Map(found.map((p) => [String(p.id), p.name]));
        // A person who left the organisation keeps the grant until the owner
        // removes it, so they are listed too, by the only label left.
        return { sharedWith: ids, sharedWithPeople: ids.map((id) => ({ id, name: byId.get(id) || id })) };
    }
    const sharedWithYou = ids.includes(String(viewerId));
    let sharedBy: { name: string } | null = null;
    if (note.ownerId && orgId) {
        const [owner] = await deps.namesByIds(orgId, [String(note.ownerId)]);
        sharedBy = owner ? { name: owner.name } : null;
    }
    return { sharedWith: [], sharedBy, sharedWithYou };
}

/**
 * The ids from `requested` that may hold the note: active members of its own
 * organisation, not the owner, no duplicates, at most MAX_SHARED_WITH. The
 * ones left out are returned too, so a route can refuse instead of quietly
 * dropping a person. An id already on the note (`current`) is kept whatever
 * the directory says: someone who left keeps the grant until the owner
 * removes them (describeAudience lists them), and the rest of the list stays
 * editable meanwhile. Nobody new gets in that way.
 */
export async function cleanSharedWith(
    { orgId, ownerId, requested, current = [] }: { orgId: string; ownerId: string; requested: readonly unknown[]; current?: readonly unknown[] },
    deps: AudienceDeps,
): Promise<{ ids: string[]; refused: string[] }> {
    const wanted = idsOf(requested).filter((id) => id !== String(ownerId));
    if (!wanted.length) return { ids: [], refused: [] };
    const kept = new Set(idsOf(current));
    const fresh = wanted.filter((id) => !kept.has(id));
    const members = new Set(fresh.length ? (await deps.namesByIds(orgId, fresh)).map((p) => String(p.id)) : []);
    const ids = wanted.filter((id) => kept.has(id) || members.has(id)).slice(0, MAX_SHARED_WITH);
    return { ids, refused: wanted.filter((id) => !ids.includes(id)) };
}

export interface NotifyDeps {
    createNotification(n: { userId: string; category?: string; title: string; message?: string; link?: string | null }): Promise<unknown>;
    /** `{ title, message }` of `meetings.shared_notify` in the recipient's language. */
    renderText(userId: string, vars: Record<string, string>): Promise<{ title: string; message: string }>;
    meetingPath(noteId: string): string;
}

/** Tell each person in `userIds` (except the owner) that a note was shared with them. Returns how many were told. */
export async function notifySharedWith(
    { noteId, title, ownerId, ownerName, userIds }: { noteId: string; title: string; ownerId: string; ownerName: string; userIds: readonly string[] },
    deps: NotifyDeps,
): Promise<number> {
    let told = 0;
    for (const userId of idsOf(userIds)) {
        if (userId === String(ownerId)) continue;
        try {
            const text = await deps.renderText(userId, { title: title || '', owner: ownerName || '' });
            await deps.createNotification({ userId, category: 'info', title: text.title, message: text.message, link: deps.meetingPath(noteId) });
            told += 1;
        } catch (err) {
            log.warn(`[MeetingAudience] notification to ${userId} not created: ${(err as Error)?.message}`);
        }
    }
    return told;
}

/** The real collaborators: the user directory, the bell and the server's translations. */
export function defaultDeps(): AudienceDeps & NotifyDeps {
    const userStore = () => nodeRequire('../../stores/userStore.js');
    return {
        namesByIds: (orgId, ids) => userStore().directoryNamesByIds(orgId, ids),
        createNotification: (n) => nodeRequire('../../stores/notificationStore.js').createNotification(n),
        meetingPath: (noteId) => nodeRequire('../../utils/appPaths.js').meetingPath(noteId),
        renderText: async (userId, vars) => {
            const translate = nodeRequire('../../i18n/translate.js').translate as (locale: string, key: string, v: Record<string, string>) => Promise<string>;
            let locale = 'en';
            try { locale = (await userStore().getUser(userId))?.preferredLocale || 'en'; } catch { locale = 'en'; }
            return {
                title: await translate(locale, 'meetings.shared_notify.title', vars),
                message: await translate(locale, 'meetings.shared_notify.message', vars),
            };
        },
    };
}

/**
 * After an import shared a new note with the invited colleagues: one bell each,
 * naming the owner. Best-effort, never throws: the note is saved either way.
 */
export async function notifyImportedAudience(
    { noteId, title, ownerId, orgId, userIds }: { noteId: string; title: string; ownerId: string; orgId: string | null; userIds: readonly string[] },
    deps: AudienceDeps & NotifyDeps = defaultDeps(),
): Promise<number> {
    try {
        if (!orgId || !idsOf(userIds).length) return 0;
        const [owner] = await deps.namesByIds(orgId, [String(ownerId)]);
        return await notifySharedWith({ noteId, title, ownerId, ownerName: owner?.name || '', userIds }, deps);
    } catch (err) {
        log.warn(`[MeetingAudience] attendees of ${noteId} not told: ${(err as Error)?.message}`);
        return 0;
    }
}
