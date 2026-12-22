// @typecheck strict
/**
 * An account without a home organisation can administer the installation
 * records only on a standalone server or as its platform administrator.
 * A permission from a group in another organisation never grants that scope.
 * @param {import('./orgScope').OrgScope} scope
 */
async function mayUseDefaultCompliance(scope) {
    if (scope.homeOrgId || !scope.userId || scope.identityError) return false;
    if (require('../license').deploymentMode() !== 'self-hosted') return false;
    if (scope.isSuperAdmin) return true;
    return !scope.orgId && !await require('../stores/userStore').hasAnyOrganization();
}

module.exports = { mayUseDefaultCompliance };
