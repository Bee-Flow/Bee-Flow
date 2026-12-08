/**
 * What an assistant's grant of ONE app table lets it read of the OTHER tables a lookup
 * reaches through it: the table a relation points at (readable names in relation cells,
 * `<relation>.<column>` filters) and the details table (`details.<field>` columns).
 *
 * The app resolves those for the asker's role (appStudio/tableLookupTarget.mts). The grant
 * narrows further: a related or details table is kept only when the same assistant was
 * granted that table too, and then only with the columns and the own-rows scope of that
 * grant. Without it a relation cell stays an id, a dotted filter is refused, and no
 * details column is offered.
 */

import type { AccessFilter, DetailsTable, LinkedTable, LookupTableMeta, LookupTarget } from '../dataEngine/tableLookupShape.mts';

export type AppTableGrant = { scope?: string; columns?: string[] | '*' };
export type AppTableGrants = Record<string, AppTableGrant | undefined>;

function grantFor(grants: AppTableGrants, appId: string, meta: LookupTableMeta): AppTableGrant | null {
    for (const id of [meta.id, meta.key]) {
        if (typeof id !== 'string' || !id) continue;
        const key = `${appId}/${id}`;
        if (Object.hasOwn(grants, key) && grants[key]) return grants[key] as AppTableGrant;
    }
    return null;
}

const allows = (grant: AppTableGrant, key: string): boolean => grant.columns === '*' || (Array.isArray(grant.columns) && grant.columns.includes(key));

function ownRows(filter: AccessFilter, grant: AppTableGrant, userId: string): AccessFilter {
    return grant.scope === 'own' ? { ...filter, where: `(${filter.where}) AND "created_by" = ?`, params: [...filter.params, userId] } : filter;
}

/** A linked table as its own grant reads it; `keep` names a field that stays whatever the grant says (a details link). */
function narrowed<T extends LinkedTable>(linked: T, grant: AppTableGrant, userId: string, keep: string | null): T {
    const fields = (linked.tableMeta.fields || []).filter((f) => f.key === keep || allows(grant, String(f.key)));
    return { ...linked, tableMeta: { ...linked.tableMeta, fields }, accessFilter: ownRows(linked.accessFilter, grant, userId) };
}

/**
 * The target of a granted app table with `related`, `details` and the columns narrowed to
 * what the assistant's grants allow. `grant` is the grant of the target table itself.
 */
export function scopeAppTarget(target: LookupTarget, appId: string, grant: AppTableGrant, grants: AppTableGrants, userId: string): LookupTarget {
    const related: Record<string, LinkedTable> = {};
    for (const [key, rel] of Object.entries(target.related || {})) {
        const g = grantFor(grants, appId, rel.tableMeta);
        if (g) related[key] = narrowed(rel, g, userId, null);
    }
    const d = target.details;
    const dg = d ? grantFor(grants, appId, d.tableMeta) : null;
    const details: DetailsTable | null = d && dg ? narrowed(d, dg, userId, d.link) : null;
    const prefix = d ? `${d.prefix}.` : null;
    const columns = target.columns.filter((k) => {
        if (prefix && k.startsWith(prefix)) return !!(details && dg && allows(dg, k.slice(prefix.length)) && (grant.columns === '*' || allows(grant, k)));
        return allows(grant, k);
    });
    return { ...target, related: Object.keys(related).length ? related : undefined, details, columns };
}
