type Organisation = string | null | undefined;
type ReadGrants = (id: string) => Promise<readonly string[]>;

/** A caller can reuse plan reads within one request. Never keep grants on
 * the session, or carry a decision into a subsequent background run. */
export function checkOrgGrants(read: ReadGrants) {
    return async (scope: Organisation | Organisation[], feature: string, grants?: Map<string, readonly string[]>) => {
        for (const id of Array.isArray(scope) ? scope : [scope]) {
            if (!id) continue;
            let allowed = grants?.get(id);
            if (!allowed) {
                allowed = await read(id);
                grants?.set(id, allowed);
            }
            if (allowed.includes(feature)) return true;
        }
        return false;
    };
}
