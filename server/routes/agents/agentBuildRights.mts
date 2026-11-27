/**
 * Who may build agents, and what the builder's list shows of other people's work.
 *
 * Two rights open the agent builder:
 *   create_agents  make agents and change the ones you made yourself (the edit
 *                  rule in auth/agentAccess.mts reaches no further than the
 *                  owner for it);
 *   manage_agents  every agent of the organisation.
 * The builder routes take either (`AGENT_BUILD_PERMISSIONS`); the edit grade on
 * the agent then decides per agent.
 *
 * GET /agents/all lists the organisation's agents to both. A row the caller may
 * neither change nor read (a colleague's unpublished draft, for anyone who is not
 * an organisation or agent admin) is reduced to its name and its owner
 * (`projectUnreachable`): no prompt, no configuration, no knowledge links, no
 * statistics. The projection is an allow-list, so a column added to agents later
 * stays out of it.
 */

/** The rights that open the agent builder; either one is enough. */
export const AGENT_BUILD_PERMISSIONS: readonly string[] = Object.freeze(['create_agents', 'manage_agents']);

export type OrgPermissions = { holds: (permission: string, orgId: string | null | undefined) => boolean };

/** May the caller create an agent in `orgId` (one of the two rights held IN that organisation)? */
export function buildsAgentsIn(byOrg: OrgPermissions | null | undefined, orgId: string | null | undefined): boolean {
    if (!byOrg || !orgId) return false;
    return AGENT_BUILD_PERMISSIONS.some((p) => byOrg.holds(p, orgId));
}

/** The list row fields read here; everything else rides along on a reachable row. */
export type ListedAgent = {
    id: string;
    name?: string | null;
    owner_id?: string | null;
    organization_id?: string | null;
    organizationId?: string | null;
    organizationName?: string | null;
    is_published?: boolean | number | null;
    can_edit?: boolean;
    [key: string]: unknown;
};

/** What a row the caller cannot reach is reduced to. */
export type ProjectedAgent = {
    id: string;
    name: string | null;
    owner_id: string | null;
    owner_name: string | null;
    organization_id: string | null;
    organizationId: string | null;
    organizationName: string | null;
    is_published: boolean;
    can_edit: false;
    restricted: true;
};

/** One row reduced to name and owner. */
export function projectAgent(row: ListedAgent, ownerName: string | null): ProjectedAgent {
    return {
        id: row.id,
        name: typeof row.name === 'string' ? row.name : null,
        owner_id: row.owner_id ?? null,
        owner_name: ownerName,
        organization_id: row.organization_id ?? null,
        organizationId: row.organizationId ?? row.organization_id ?? null,
        organizationName: row.organizationName ?? null,
        is_published: !!row.is_published,
        can_edit: false,
        restricted: true,
    };
}

/** A user row as the directory read returns it. */
export type OwnerRow = { id: string; displayName?: string | null; username?: string | null };

/** The name to show for an owner: the display name, else a username that is not an e-mail address. */
export function ownerLabel(row: OwnerRow | null | undefined): string | null {
    const display = typeof row?.displayName === 'string' ? row.displayName.trim() : '';
    if (display) return display;
    const user = typeof row?.username === 'string' ? row.username.trim() : '';
    return user && !user.includes('@') ? user : null;
}

export type ProjectionDeps = {
    /** May the caller read this agent (owner, system agent, published audience)? */
    canRead: (row: ListedAgent) => Promise<boolean>;
    /** The owners' user rows, for the distinct owners of the projected rows only. */
    owners: (ids: string[]) => Promise<OwnerRow[]>;
    /** A failed owner read leaves the names out; the list is still served. */
    onOwnerError?: (err: unknown) => void;
};

/**
 * Every row the caller may change (`can_edit === true`) or read stays as it is;
 * every other row is projected to name and owner. Order is kept.
 */
export async function projectUnreachable(rows: ListedAgent[], deps: ProjectionDeps): Promise<Array<ListedAgent | ProjectedAgent>> {
    const reachable = await Promise.all(rows.map(async (row) => row.can_edit === true
        || await Promise.resolve().then(() => deps.canRead(row)).catch(() => false)));
    const ownerIds = [...new Set(rows.filter((_, i) => !reachable[i]).map((r) => r.owner_id).filter((id): id is string => typeof id === 'string' && id !== ''))];
    const names = new Map<string, string | null>();
    if (ownerIds.length > 0) {
        try {
            for (const row of await deps.owners(ownerIds)) names.set(row.id, ownerLabel(row));
        } catch (err) {
            deps.onOwnerError?.(err);
        }
    }
    return rows.map((row, i) => (reachable[i] ? row : projectAgent(row, (row.owner_id && names.get(row.owner_id)) || null)));
}
