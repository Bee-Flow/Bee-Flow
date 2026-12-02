/**
 * A mail folder (Outlook) or label (Gmail) given by NAME, as the id the provider wants.
 *
 * Graph addresses a folder by its id or by one of its well-known names (`inbox`, `sentitems`, …);
 * a display name such as "Beeflow" in `/mailFolders/Beeflow/messages` is read as a malformed id and
 * refused. Gmail filters on label ids: system labels use their name as id (`INBOX`), a label a person
 * made has an id like `Label_12`. So a name is looked up first:
 *
 *   Outlook  a well-known name (spaces and case ignored: "Sent Items" is `sentitems`) is used as it is;
 *            anything else is matched against the display names, case-insensitively, in the mailbox
 *            the connector reads (`/me` or `/users/{shared address}`). "Inbox/Beeflow" walks the path
 *            one level at a time; a single name is looked for at the top level first, then directly
 *            under the inbox (where people make their folders). A localised name ("Postvak IN") is
 *            simply the inbox's display name.
 *   Gmail    a system label by its id (any case), else a label whose name matches (Gmail spells a
 *            nested label "Parent/Child" itself), else a label id given as it is.
 *
 * No folder of that name: a 404 `folder_not_found` that names the folder and carries a few names that
 * do exist, so the person sees what to type instead.
 */

type GraphPage = { value?: Array<{ id?: unknown; displayName?: unknown }>; '@odata.nextLink'?: unknown } | null | undefined;
export type GraphGet = (path: string) => Promise<GraphPage>;

type GmailLabel = { id?: string | null; name?: string | null; type?: string | null };
export type GmailLabels = { users: { labels: { list: (p: { userId: string }) => Promise<{ data?: { labels?: GmailLabel[] | null } }> } } };

export type FolderNotFound = Error & { status: 404; code: 'folder_not_found'; folder: string; folders: string[] };

/** Graph's well-known folder names. */
const OUTLOOK_WELL_KNOWN: ReadonlySet<string> = new Set([
    'archive', 'clutter', 'conflicts', 'conversationhistory', 'deleteditems', 'drafts', 'inbox', 'junkemail',
    'localfailures', 'msgfolderroot', 'outbox', 'recoverableitemsdeletions', 'scheduled', 'searchfolders',
    'sentitems', 'serverfailures', 'syncissues',
]);

/** Gmail's system labels, whose id is their name. */
const GMAIL_SYSTEM: ReadonlySet<string> = new Set([
    'INBOX', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'STARRED', 'IMPORTANT', 'UNREAD', 'CHAT',
    'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS',
]);

/** Folder names a "not found" answer lists at most. */
const HINT_NAMES = 8;
/** Pages of folders one level reads at most (100 per page). */
const MAX_PAGES = 5;
const FOLDER_SELECT = '$select=id,displayName&$top=100';

const fold = (s: unknown): string => String(s ?? '').trim().toLowerCase();

/** Graph's base path for a mailbox: the shared one by its address, else the signed-in user's own. */
export function mailboxBase(mailbox: { mode?: string; address?: string } | null | undefined): string {
    return mailbox?.mode === 'shared' && mailbox.address ? `/users/${encodeURIComponent(mailbox.address)}` : '/me';
}

/** A well-known Graph name for this text, or null. */
export function outlookWellKnown(name: string): string | null {
    let compact = '';
    for (const ch of name.toLowerCase()) if (ch !== ' ' && ch !== '_' && ch !== '-') compact += ch;
    return OUTLOOK_WELL_KNOWN.has(compact) ? compact : null;
}

/** The path segments of a folder name: "Inbox/Beeflow" → ["Inbox", "Beeflow"]. */
export function folderPath(name: string): string[] {
    return String(name).split('/').map((s) => s.trim()).filter(Boolean);
}

export function folderNotFound(folder: string, names: string[]): FolderNotFound {
    const shown = [...new Set(names.filter(Boolean))].slice(0, HINT_NAMES);
    const list = shown.length ? ` Folders there: ${shown.join(', ')}.` : '';
    return Object.assign(new Error(`There is no folder called "${folder}" in this mailbox.${list}`), {
        status: 404 as const, code: 'folder_not_found' as const, folder, folders: shown,
    });
}

type Folder = { id: string; name: string };

/** Every folder of one level (following Graph's next page, up to MAX_PAGES). */
async function listLevel(get: GraphGet, path: string): Promise<Folder[]> {
    const out: Folder[] = [];
    let next: string | null = `${path}?${FOLDER_SELECT}`;
    for (let page = 0; next && page < MAX_PAGES; page += 1) {
        const res = await get(next);
        for (const f of res?.value || []) {
            if (typeof f?.id === 'string' && f.id) out.push({ id: f.id, name: String(f.displayName ?? '') });
        }
        next = typeof res?.['@odata.nextLink'] === 'string' ? res['@odata.nextLink'] : null;
    }
    return out;
}

const byName = (list: Folder[], name: string): Folder | undefined => list.find((f) => fold(f.name) === fold(name));

/** The id of the first path segment: a well-known name, a top-level folder, or (alone) one under the inbox. */
async function firstSegment(get: GraphGet, base: string, segment: string, alone: boolean, seen: string[]): Promise<string | null> {
    const known = outlookWellKnown(segment);
    if (known) return known;
    const top = await listLevel(get, `${base}/mailFolders`);
    seen.push(...top.map((f) => f.name));
    const hit = byName(top, segment);
    if (hit) return hit.id;
    if (!alone) return null;
    const underInbox = await listLevel(get, `${base}/mailFolders/inbox/childFolders`);
    seen.push(...underInbox.map((f) => f.name));
    return byName(underInbox, segment)?.id ?? null;
}

/**
 * The Graph id (or well-known name) of a folder given by name, in the mailbox at `base`
 * (`/me` or `/users/{address}`). Throws `folder_not_found` when there is none.
 */
export async function resolveOutlookFolder(get: GraphGet, base: string, name: string | null | undefined): Promise<string> {
    const wanted = String(name ?? '').trim() || 'inbox';
    const segments = folderPath(wanted);
    if (!segments.length) return 'inbox';
    if (segments.length === 1) {
        const known = outlookWellKnown(segments[0]);
        if (known) return known;
    }
    const seen: string[] = [];
    let id = await firstSegment(get, base, segments[0], segments.length === 1, seen);
    for (let i = 1; id && i < segments.length; i += 1) {
        const children = await listLevel(get, `${base}/mailFolders/${encodeURIComponent(id)}/childFolders`);
        if (i === segments.length - 1) seen.push(...children.map((f) => f.name));
        id = byName(children, segments[i])?.id ?? null;
    }
    if (!id) throw folderNotFound(wanted, seen);
    return id;
}

/** The label id for a label given by name (or id). Throws `folder_not_found` when there is none. */
export async function resolveGmailLabel(gmail: GmailLabels, name: string | null | undefined): Promise<string> {
    const wanted = String(name ?? '').trim() || 'INBOX';
    const upper = wanted.toUpperCase();
    if (GMAIL_SYSTEM.has(upper)) return upper;
    const res = await gmail.users.labels.list({ userId: 'me' });
    const labels = (res?.data?.labels || []).filter((l): l is GmailLabel & { id: string } => typeof l?.id === 'string' && !!l.id);
    const hit = labels.find((l) => fold(l.name) === fold(wanted)) || labels.find((l) => l.id === wanted);
    if (hit) return hit.id;
    const own = labels.filter((l) => l.type !== 'system').map((l) => String(l.name ?? ''));
    throw folderNotFound(wanted, ['Inbox', ...own]);
}
