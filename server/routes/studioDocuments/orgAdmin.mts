/**
 * The organisation-admin decisions of the document routes (routes/studioDocuments.js),
 * taken IN the organisation concerned: org_admin held through a group of another
 * organisation decides nothing here.
 *
 *   isOrgAdminIn(req, orgId)  org_admin held in `orgId` (the house style of that org).
 *   isTeamAdmin(req)          the `isAdmin` of a document write: org_admin held in the
 *                             caller's HOME organisation (users.organizationId), the one
 *                             documentStore compares a team template or section against.
 *
 * Built by routes/studioDocuments.js with its own collaborators, so a test that
 * stubs those stubs these too.
 */

// Structural, as in auth/adminOrg.mts: no 'express' types are needed to check it.
type SessionLike = { user?: { id?: string } | null };
type RequestLike = { session: SessionLike };

export type DocumentOrgAdminDeps = {
    hasPermission: (userId: string, permission: string, session: SessionLike) => Promise<boolean>;
    hasPermissionInOrg: (userId: string, permission: string, orgId: string, session: SessionLike) => Promise<boolean>;
    getUser: (userId: string) => Promise<{ organizationId?: string | null } | null | undefined>;
};

export function createDocumentOrgAdmin(deps: DocumentOrgAdminDeps) {
    async function isOrgAdminIn(req: RequestLike, orgId: string | null | undefined): Promise<boolean> {
        const userId = req.session.user?.id;
        return !!userId && !!orgId && deps.hasPermissionInOrg(userId, 'org_admin', orgId, req.session);
    }

    async function isTeamAdmin(req: RequestLike): Promise<boolean> {
        const userId = req.session.user?.id;
        if (!userId) return false;
        // Without org_admin anywhere there is no organisation to look up.
        if (!(await deps.hasPermission(userId, 'org_admin', req.session))) return false;
        return isOrgAdminIn(req, (await deps.getUser(userId))?.organizationId);
    }

    return { isOrgAdminIn, isTeamAdmin };
}
