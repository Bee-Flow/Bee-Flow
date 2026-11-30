/**
 * Microsoft 365 mail a person CHOSE, by polling: a mail they gave an Outlook category (say "Bee"), or a mail they
 * moved into a folder. The selection variants of a Cowork item that starts on a mail (core/cowork/mailTriggerRun.mts).
 *
 * Why polling, and why on `lastModifiedDateTime`: giving a mail a category or moving it is a CHANGE to a message
 * that may have arrived days ago, so the inbox read of ./msGraphMail.mts (new mail since `receivedDateTime`) never
 * sees it, and Graph has no change notifications for a shared mailbox on delegated access. Every change to a message
 * moves its `lastModifiedDateTime`, so a mail can come back on a later tick (read, flagged, answered): the item's run
 * claim on schedule + message id (stores/coworkTriggerStore.js claimEventRun) makes sure it starts one run only.
 *
 * Graph rules this follows (List messages, $filter / $orderby): a property in $orderby must also be in $filter, and
 * come first there; a string in $filter is quoted with ' and a ' inside it is doubled.
 */

import { createHash } from 'node:crypto';
import type { Mailbox } from '../../../core/integrations/outlookMailbox.mts';
import { mailboxBase } from '../../../core/integrations/outlookMailbox.mts';

/** A mail the person marked with this category, or put into this folder. */
export type MailSelection = { kind: 'category'; name: string } | { kind: 'folder'; name: string };

/** Longer than Outlook allows for a category or a folder name, so never a real one. */
const MAX_NAME = 255;
// A name with control characters is refused, not cleaned.
const CONTROL = /[\u0000-\u001f\u007f]/;

function nameOf(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    if (!name || name.length > MAX_NAME || CONTROL.test(name)) return null;
    return name;
}

/**
 * The selection a trigger's filter asks for: `category` wins over `folder` when both are set (the editor offers one).
 * Null for "every new mail" (or a name that cannot be one).
 */
export function mailSelectionOf(filter: Record<string, unknown> | null | undefined): MailSelection | null {
    const category = nameOf(filter?.category);
    if (category) return { kind: 'category', name: category };
    const folder = nameOf(filter?.folder);
    if (folder) return { kind: 'folder', name: folder };
    return null;
}

/** A short one-way reference of the selection: a cursor never carries over to another category or folder. */
export function selectionRef(selection: MailSelection): string {
    return `${selection.kind}:${createHash('sha256').update(selection.name.toLowerCase()).digest('hex').slice(0, 10)}`;
}

/** A string literal for Graph's $filter. */
export function odataString(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

type GraphList = { value?: Array<{ id?: unknown }> } | null | undefined;
type Fetch = (path: string) => Promise<GraphList>;

/**
 * The id of the folder with this name: a top-level folder first, else one directly under the inbox (where people make
 * them). Null when there is none; the caller says so in words the owner can act on.
 */
export async function resolveFolderId(fetch: Fetch, mailbox: Mailbox, name: string): Promise<string | null> {
    const base = mailboxBase(mailbox);
    const where = `$filter=displayName eq ${encodeURIComponent(odataString(name))}&$select=id&$top=1`;
    for (const path of [`${base}/mailFolders?${where}`, `${base}/mailFolders('inbox')/childFolders?${where}`]) {
        const id = (await fetch(path))?.value?.[0]?.id;
        if (typeof id === 'string' && id) return id;
    }
    return null;
}

/** The messages path of a selection, before its time filter. */
export function selectionPath(mailbox: Mailbox, selection: MailSelection, folderId: string | null): { path: string; extraFilter: string } {
    const base = mailboxBase(mailbox);
    if (selection.kind === 'folder') return { path: `${base}/mailFolders('${encodeURIComponent(folderId || '')}')/messages`, extraFilter: '' };
    return { path: `${base}/messages`, extraFilter: ` and categories/any(c:c eq ${encodeURIComponent(odataString(selection.name))})` };
}

/** The query of one tick: what changed since `t`, oldest first, ids and times only. */
export function selectionQuery(mailbox: Mailbox, selection: MailSelection, folderId: string | null, t: string, top: number): string {
    const { path, extraFilter } = selectionPath(mailbox, selection, folderId);
    return `${path}?$filter=lastModifiedDateTime ge ${t}${extraFilter}&$orderby=lastModifiedDateTime asc&$top=${top}&$select=id,lastModifiedDateTime`;
}
