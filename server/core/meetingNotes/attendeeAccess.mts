/**
 * Which colleagues an imported meeting note is shared with: everyone INVITED
 * who is an active member of the owner's organisation, matched in this order:
 *
 *   1. the Entra object id Microsoft gives for a Teams participant
 *      (users."azureUserId");
 *   2. the account e-mail address of the invite;
 *   3. for an address that matched nobody, Microsoft Graph: a distribution
 *      list or Microsoft 365 group with that address is expanded to its
 *      members (by object id), and an alias is matched through the
 *      proxyAddresses of the user who owns it.
 *
 * Step 3 only runs with a Microsoft session, is bounded (MAX_GRAPH_LOOKUPS
 * addresses, one page of members per group) and stops at the first refusal
 * (a token without directory read rights): matching then falls back to steps
 * 1 and 2. Nobody outside the organisation is ever matched, the owner is
 * never in the list, and it holds at most MAX_SHARED_WITH people.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log.js') as { warn: (message: string) => void };

export const MAX_SHARED_WITH = 50;
export const MAX_GRAPH_LOOKUPS = 20;
const GROUP_MEMBERS_PAGE = 200;

export interface Attendee {
    email?: string | null;
    displayName?: string | null;
    /** The Entra object id of a Teams participant, when Microsoft gave one. */
    objectId?: string | null;
}

export interface AttendeeAccessDeps {
    findOrgMembersByIdentity(orgId: string, who: { objectIds?: string[]; emails?: string[] }): Promise<string[]>;
    /** Graph GET of a path (e.g. `/users?...`); omitted when there is no session. */
    graphGet?: (path: string) => Promise<{ value?: Array<{ id?: unknown }> } | null>;
}

function clean(v: unknown): string {
    return String(v ?? '').trim().toLowerCase();
}

/** An OData string literal: a quote doubled. */
function odata(value: string): string {
    return value.split("'").join("''");
}

/** The object ids a Graph lookup found for one address: a group's members, or the user owning the alias. */
async function objectIdsForAddress(address: string, graphGet: NonNullable<AttendeeAccessDeps['graphGet']>): Promise<string[]> {
    const literal = encodeURIComponent(`'${odata(address)}'`);
    const groups = await graphGet(`/groups?$filter=mail eq ${literal}&$select=id`);
    const group = (groups?.value || []).map((g) => String(g?.id || '')).find(Boolean);
    if (group) {
        const members = await graphGet(`/groups/${encodeURIComponent(group)}/transitiveMembers/microsoft.graph.user?$select=id&$top=${GROUP_MEMBERS_PAGE}`);
        return (members?.value || []).map((m) => clean(m?.id)).filter(Boolean);
    }
    const proxy = encodeURIComponent(`'smtp:${odata(address)}'`);
    const users = await graphGet(`/users?$filter=proxyAddresses/any(x:x eq ${proxy})&$select=id`);
    return (users?.value || []).map((u) => clean(u?.id)).filter(Boolean);
}

export async function resolveAttendeeUsers(
    { ownerId, orgId, attendees }: { ownerId: string; orgId: string | null; attendees: readonly Attendee[] },
    deps: AttendeeAccessDeps,
): Promise<string[]> {
    if (!orgId) return [];
    const list = Array.isArray(attendees) ? attendees : [];
    const objectIds = [...new Set(list.map((a) => clean(a?.objectId)).filter(Boolean))];
    const emails = [...new Set(list.map((a) => clean(a?.email)).filter(Boolean))];
    const found = new Set<string>();
    const add = (ids: string[]) => { for (const id of ids) if (id && id !== String(ownerId)) found.add(id); };

    if (objectIds.length) add(await deps.findOrgMembersByIdentity(orgId, { objectIds }));
    const unmatched: string[] = [];
    for (const email of emails) {
        const ids = await deps.findOrgMembersByIdentity(orgId, { emails: [email] });
        if (ids.length) add(ids);
        else unmatched.push(email);
    }

    if (deps.graphGet && unmatched.length) {
        const viaGraph: string[] = [];
        for (const address of unmatched.slice(0, MAX_GRAPH_LOOKUPS)) {
            try {
                viaGraph.push(...await objectIdsForAddress(address, deps.graphGet));
            } catch (err) {
                // Usually a token without directory read rights: the rest
                // would be refused the same way.
                log.warn(`[AttendeeAccess] group and alias lookup stopped: ${(err as Error)?.message}`);
                break;
            }
        }
        if (viaGraph.length) add(await deps.findOrgMembersByIdentity(orgId, { objectIds: [...new Set(viaGraph)] }));
    }
    return [...found].slice(0, MAX_SHARED_WITH);
}

/**
 * Teams participants with an Entra object id, from the online meeting
 * (`participants.attendees[].identity.user.id`). [] when Microsoft gives none.
 */
export function participantsOf(meeting: unknown): Attendee[] {
    const attendees = (meeting as { participants?: { attendees?: unknown[] } } | null)?.participants?.attendees;
    if (!Array.isArray(attendees)) return [];
    const out: Attendee[] = [];
    for (const a of attendees) {
        const node = a as { upn?: unknown; identity?: { user?: { id?: unknown; displayName?: unknown } } };
        const objectId = clean(node?.identity?.user?.id);
        const email = clean(node?.upn);
        if (!objectId && !email) continue;
        out.push({ objectId: objectId || null, email: email || null, displayName: String(node?.identity?.user?.displayName || '') || null });
    }
    return out;
}
