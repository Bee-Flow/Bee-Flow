/**
 * Who the owner shares a task with, and who can get it. A share is a colleague's id, what they can do (see it, or also
 * answer what it asks) and their name; a colleague is an id and a name only, never an address. At most one colleague
 * answers: giving someone that role leaves the one who had it able to see it, as the web's guided share does
 * (agent-hub components/cowork/task/CoworkGuidedShare.tsx).
 */

export type ShareRole = 'viewer' | 'approver';

export interface Share {
    userId: string;
    role: ShareRole;
    name: string | null;
}

export interface Colleague {
    id: string;
    name: string;
}

/** What the server is sent: the grant only, without the name it answered with. */
export function grantsOf(shares: readonly Share[]): { userId: string; role: ShareRole }[] {
    return shares.map(({ userId, role }) => ({ userId, role }));
}

/** The one who answers now, other than `userId`, if giving `userId` the role `role` takes it from them. */
export function replacedApprover(shares: readonly Share[], userId: string, role: ShareRole): Share | null {
    if (role !== 'approver') return null;
    return shares.find((s) => s.role === 'approver' && s.userId !== userId) ?? null;
}

/** The shares once `userId` has the role `role`: added at the end when new, and the earlier answerer can only see it. */
export function withAccess(shares: readonly Share[], userId: string, role: ShareRole, name: string | null = null): Share[] {
    const replaced = replacedApprover(shares, userId, role);
    const others = shares.filter((s) => s.userId !== userId).map((s) => (s.userId === replaced?.userId ? { ...s, role: 'viewer' as const } : s));
    const before = shares.find((s) => s.userId === userId);
    return [...others, { userId, role, name: before?.name ?? name }];
}

export function withoutAccess(shares: readonly Share[], userId: string): Share[] {
    return shares.filter((s) => s.userId !== userId);
}

/** A colleague's name: from the colleague list, else from the share, else a neutral word (never the id). */
export function nameOf(userId: string, colleagues: readonly Colleague[], shares: readonly Share[], fallback: string): string {
    return colleagues.find((c) => c.id === userId)?.name || shares.find((s) => s.userId === userId)?.name || fallback;
}

/** The colleagues it is not shared with yet. */
export function freeColleagues(colleagues: readonly Colleague[], shares: readonly Share[]): Colleague[] {
    return colleagues.filter((c) => !shares.some((s) => s.userId === c.id));
}

/** The closed row's value: the names it is shared with, or null when it is shared with nobody. */
export function sharedWithLine(shares: readonly Share[]): string | null {
    if (shares.length === 0) return null;
    return shares.map((s) => s.name ?? '').filter(Boolean).join(', ') || String(shares.length);
}
