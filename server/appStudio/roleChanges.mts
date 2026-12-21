/** Role audiences when comparing a proposed design with the owner’s current app. */
type Obj = Record<string, unknown>;

export const roleList = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : null);

/** Visibility is public to the app when the role list is absent or empty.
 * Field read/write rules have different semantics for an explicit empty list. */
export function visibleRoles(node: Obj): string[] | null {
    const roles = roleList(node.visibleToRoles);
    return roles?.length ? roles : null;
}

/** True when `after` reaches a role `before` did not (null = every role). */
export function gains(before: string[] | null, after: string[] | null): boolean {
    if (before === null) return false;
    if (after === null) return true;
    return after.some((r) => !before.includes(r));
}
