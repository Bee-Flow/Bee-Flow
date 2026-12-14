/**
 * Who a report is mailed to, and as whom it is read. A delivery names e-mail addresses; each one is
 * resolved to a PERSON of the app's organisation here, and the report is then read as that person:
 *
 *   an address that is no member of the organisation          refused ('not_member')
 *   an account that is not active                             refused ('inactive')
 *   a person who may not open the app (its audience)          refused ('no_access')
 *   a person whose role does not show the screen              refused ('no_screen')
 *   a person who switched the reports of the app off          refused ('opted_out')
 *
 * What is left reads under their own role and row rules (`recipientCtx`), never the owner's. The
 * answer counts the refusals by reason and never lists an address, so neither a log nor a result
 * of a run holds one.
 */

import { createRequire } from 'node:module';

import { measureLimit } from '../../core/dataEngine/measures/measureLimits.mts';
import { optedOut } from './deliveryPreference.mts';
import type { MeasureReadCtx } from '../measureRead.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type App = { id: string; userId: string; organizationId?: string | null; isPublished?: boolean };
export type UserRow = Obj & { id: string; email?: string | null; status?: string | null; organizationId?: string | null; preferredLocale?: string | null };

export type Refusal = 'not_member' | 'inactive' | 'no_access' | 'no_screen' | 'opted_out' | 'over_cap' | 'blocked' | 'send_failed';
export type Recipient = { user: UserRow; email: string; role: string | null; viewer: Obj };

/** What the resolution reads, each loaded when first asked (a test injects its own). */
export type RecipientDeps = {
    memberIdByEmail: (orgId: string, email: string) => Promise<string | null>;
    getUser: (userId: string) => Promise<UserRow | null>;
    isActive: (user: UserRow) => boolean;
    audienceOf: (user: UserRow) => Promise<{ userGroups: string[]; orgIds: string[] }>;
    canOpen: (app: App, userId: string, userGroups: string[], orgIds: string[]) => Promise<boolean>;
    roleOf: (app: App, userId: string, model: unknown, userGroups: string[]) => Promise<string | null>;
    sees: (screen: unknown, role: string | null) => boolean;
    withAttributes: (viewer: Obj, model: unknown) => Promise<Obj>;
    optedOut: (appId: string) => Promise<Set<string>>;
};

export function realRecipientDeps(): RecipientDeps {
    const users = () => nodeRequire('../../stores/userStore') as { getUser: RecipientDeps['getUser']; findOrgMemberIdByEmail: RecipientDeps['memberIdByEmail']; getAllGroups: () => Promise<unknown[]> };
    const apps = () => nodeRequire('../../stores/studioAppStore') as { canReadStudioAppAsync: RecipientDeps['canOpen'] };
    return {
        memberIdByEmail: (orgId, email) => users().findOrgMemberIdByEmail(orgId, email),
        getUser: (id) => users().getUser(id),
        isActive: (user) => (nodeRequire('../../auth/accountStatusGate') as { isActiveAccount: (u: unknown) => boolean }).isActiveAccount(user),
        audienceOf: async (user) => {
            const { resolveUserGroups } = nodeRequire('../../auth/audience') as { resolveUserGroups: (id: string) => Promise<string[]> };
            const { orgIdsForUser } = nodeRequire('../../auth/orgMembership') as { orgIdsForUser: (u: unknown, groups: unknown[]) => Set<string> };
            return { userGroups: await resolveUserGroups(user.id), orgIds: [...orgIdsForUser(user, await users().getAllGroups())] };
        },
        canOpen: (app, userId, groups, orgIds) => apps().canReadStudioAppAsync(app, userId, groups, orgIds),
        roleOf: async (app, userId, model, userGroups) => {
            const gateway = nodeRequire('../rlsGateway') as { resolveViewerRole: (a: unknown, u: string, m: unknown, au: unknown) => Promise<string | null> };
            return (await gateway.resolveViewerRole(app, userId, model, { userGroups })) || null;
        },
        sees: (screen, role) => (nodeRequire('../runGateRules.js') as { roleAllows: (o: unknown, r: string | null) => boolean }).roleAllows(screen, role),
        withAttributes: (viewer, model) => (nodeRequire('../viewerAttributes.mts') as { withViewerAttributes: (v: Obj, m: unknown) => Promise<Obj> }).withViewerAttributes(viewer, model),
        optedOut,
    };
}

export type Resolved = { recipients: Recipient[]; refused: Record<Refusal, number>; asked: number };

const emptyCounts = (): Record<Refusal, number> => ({ not_member: 0, inactive: 0, no_access: 0, no_screen: 0, opted_out: 0, over_cap: 0, blocked: 0, send_failed: 0 });
const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && v.includes('@') && !/\s/.test(v);

/** Who `email` is as a recipient, or why they are none: a member of the organisation who is active, may open the app and see the screen. */
async function recipientOf(email: string, scope: { app: App; model: unknown; screen: unknown | null; off: Set<string> }, deps: RecipientDeps): Promise<Recipient | Refusal> {
    const { app, model, screen, off } = scope;
    // An address outside the organisation is not a person of this app: nothing is read for it.
    const memberId = app.organizationId ? await deps.memberIdByEmail(app.organizationId, email) : null;
    const user = memberId ? await deps.getUser(memberId) : null;
    if (!user) return 'not_member';
    if (!deps.isActive(user)) return 'inactive';
    const { userGroups, orgIds } = await deps.audienceOf(user);
    if (user.id !== app.userId && !(await deps.canOpen(app, user.id, userGroups, orgIds))) return 'no_access';
    const role = await deps.roleOf(app, user.id, model, userGroups);
    if (screen && !deps.sees(screen, role)) return 'no_screen';
    if (off.has(user.id)) return 'opted_out';
    return { user, email, role, viewer: await deps.withAttributes({ id: user.id, role, organizationId: user.organizationId ?? null }, model) };
}

/**
 * Resolve the addresses of a delivery. `screen` is the screen object (or null for a delivery that
 * is not about a screen: a threshold); the first STUDIO_REPORT_DELIVERY_MAX_RECIPIENTS distinct addresses
 * are taken, the rest are counted as `over_cap`.
 */
export async function resolveRecipients(app: App, model: unknown, emails: unknown, screen: unknown | null, deps: RecipientDeps = realRecipientDeps()): Promise<Resolved> {
    const refused = emptyCounts();
    const list = [...new Set((Array.isArray(emails) ? emails : []).filter(isEmail).map((e) => e.trim().toLowerCase()))];
    const cap = measureLimit('deliveryRecipients');
    const taken = cap === Infinity ? list : list.slice(0, cap);
    refused.over_cap = list.length - taken.length;
    const out: Recipient[] = [];
    const off = await deps.optedOut(app.id);
    for (const email of taken) {
        const who = await recipientOf(email, { app, model, screen, off }, deps);
        if (typeof who === 'string') refused[who] += 1;
        else out.push(who);
    }
    return { recipients: out, refused, asked: list.length };
}

/** The context a measure read of this recipient runs in: their role and viewer, the app's data under the owner's handle. */
export function recipientCtx(app: App, model: unknown, who: Recipient): MeasureReadCtx {
    return { model, role: who.role, viewer: who.viewer, app: { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null }, ownerScope: app.userId };
}

/** The refusals as the result of a step: counts by reason, nothing else. */
export function refusalCounts(refused: Record<Refusal, number>): Record<string, number> {
    return Object.fromEntries(Object.entries(refused).filter(([, n]) => n > 0));
}
