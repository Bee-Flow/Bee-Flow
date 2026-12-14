/** Approval search, visibility predicates and stable pagination. */
export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'cancelled'];

interface Cursor {
    createdAt: string | Date;
    id: string;
}

interface Filters {
    viewer?: { userId?: string; groupIds?: string[]; orgId?: string | null } | null;
    org?: { orgId?: string } | null;
    status?: string | string[];
    cursor?: Cursor | null;
    appId?: string | null;
    automationId?: string | null;
    projectId?: string | number | null;
    q?: string | null;
}

/**
 * The scope WHERE. `viewer` is what the route proved about the caller:
 *   { userId, groupIds: [] }              — the 'mine' scope: rows they own,
 *                                           are assigned, or can decide via a group
 *   { orgId }                             — the 'org' scope: the route has
 *                                           already established org-admin rights
 * Exactly one of the two shapes is passed; both present is a caller bug.
 */
function addScope({ org, viewer }: Filters, params: unknown[], conds: string[]) {
    if (org && org.orgId) {
        params.push(org.orgId);
        conds.push(`organization_id = $${params.length}`);
    } else if (viewer && viewer.userId) {
        // Historical rows retain the tenant where they were requested.
        // A person who moved cannot carry their old seats to another tenant.
        if (viewer.orgId !== undefined) {
            params.push(viewer.orgId);
            conds.push(`(organization_id IS NULL OR organization_id = $${params.length})`);
        }
        const groupIds = Array.isArray(viewer.groupIds) ? viewer.groupIds.filter(Boolean) : [];
        params.push(viewer.userId);
        const uIdx = params.length;
        // requested_by: someone who ASKED (an app's request_approval) may watch
        // their own request — they authored its contents. View only; decide
        // rights stay with canDecide. The escalation clause mirrors canDecide:
        // the escalation target joins the decider set only once escalated_at
        // is stamped — before that the row is not theirs to see.
        if (groupIds.length) {
            params.push(groupIds);
            const gIdx = params.length;
            conds.push(`(owner_id = $${uIdx} OR assignee_user_id = $${uIdx} OR requested_by = $${uIdx} OR assignee_group_id = ANY($${gIdx})`
                + ` OR (escalated_at IS NOT NULL AND (escalate_to_user_id = $${uIdx} OR escalate_to_group_id = ANY($${gIdx})))`
                + ` OR final_approver_user_id = $${uIdx} OR final_approver_group_id = ANY($${gIdx})`
                + ` OR (approvers IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(approvers) seat`
                + ` WHERE seat->>'userId' = $${uIdx} OR seat->>'groupId' = ANY($${gIdx})))`
                // The stage chain's flat participant index — ONE indexable
                // scan (GIN). Nesting stages × seats here would be correct and
                // unservable by any index, which is why the index exists.
                + ` OR (stage_participants IS NOT NULL AND EXISTS (`
                + ` SELECT 1 FROM jsonb_array_elements(stage_participants) seat`
                + ` WHERE seat->>'userId' = $${uIdx} OR seat->>'groupId' = ANY($${gIdx}))))`);
        } else {
            conds.push(`(owner_id = $${uIdx} OR assignee_user_id = $${uIdx} OR requested_by = $${uIdx}`
                + ` OR (escalated_at IS NOT NULL AND escalate_to_user_id = $${uIdx})`
                + ` OR final_approver_user_id = $${uIdx}`
                + ` OR (approvers IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(approvers) seat`
                + ` WHERE seat->>'userId' = $${uIdx}))`
                + ` OR (stage_participants IS NOT NULL AND EXISTS (`
                + ` SELECT 1 FROM jsonb_array_elements(stage_participants) seat`
                + ` WHERE seat->>'userId' = $${uIdx})))`);
        }
    } else {
        // Fail CLOSED: a filter that scopes to nobody returns nothing rather
        // than everything.
        conds.push('FALSE');
    }
}

export function buildApprovalWhere(filters: Filters, params: unknown[]) {
    const { status = [], cursor, appId, automationId, projectId, q } = filters;
    const conds: string[] = [];
    const add = (sql: string, v: string) => { params.push(v); conds.push(sql.replace('$$', `$${params.length}`)); };
    addScope(filters, params, conds);
    const statuses = (Array.isArray(status) ? status : [status]).filter(s => APPROVAL_STATUSES.includes(s));
    if (statuses.length) { params.push(statuses); conds.push(`status = ANY($${params.length})`); }

    // Narrowing filters — always intersected with the scope above, so a
    // filter can only ever shrink what the viewer may already see.
    if (appId) add('studio_app_id = $$', String(appId));
    if (automationId) add('automation_id = $$', String(automationId));
    if (projectId) add('project_id = $$', String(projectId));
    if (q && String(q).trim()) {
        params.push(`%${String(q).trim().replace(/[%_\\]/g, '\\$&')}%`);
        conds.push(`(prompt ILIKE $${params.length} OR automation_title ILIKE $${params.length})`);
    }

    if (cursor && cursor.createdAt && cursor.id) {
        params.push(cursor.createdAt); const cIdx = params.length;
        params.push(cursor.id);
        // The cursor row's own created_at is read back: the cursor carries a JS
        // Date (milliseconds) and the column microseconds, and comparing with
        // the rounded value skips the rows that share its millisecond. The
        // carried value only stands in when that row is gone.
        conds.push(`(created_at, id) < (COALESCE((SELECT c.created_at FROM automation_approvals c WHERE c.id = $${params.length}), $${cIdx}::timestamptz), $${params.length})`);
    }
    return conds.join(' AND ');
}

export function encodeApprovalCursor(row: Cursor) {
    return Buffer.from(JSON.stringify({ c: row.createdAt, i: row.id }), 'utf8').toString('base64url');
}
export function decodeApprovalCursor(s: string): Cursor | null {
    try {
        const { c, i } = JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8'));
        return (c && i) ? { createdAt: c, id: i } : null;
    } catch { return null; }
}
