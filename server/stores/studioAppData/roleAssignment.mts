/**
 * An app may describe the owner in its role list and access rules. Only the
 * app's user_id establishes ownership. No member, group or default grants it.
 */
export function isAssignableRole(role: unknown): role is string {
    return typeof role === 'string' && role.length > 0 && role !== 'owner';
}

function isUnassignedOrRole(value: unknown): boolean {
    return value == null || value === '' || isAssignableRole(value);
}

export function roleMappingError(mapping?: { default?: unknown; byGroup?: unknown }): string | null {
    if (!isUnassignedOrRole(mapping?.default)) {
        return 'roleMapping.default must be empty or a role other than "owner".';
    }
    const groups = mapping?.byGroup;
    if (groups != null && (typeof groups !== 'object' || Array.isArray(groups) || !Object.values(groups).every(isUnassignedOrRole))) {
        return 'roleMapping.byGroup must map groups to roles other than "owner".';
    }
    return null;
}
