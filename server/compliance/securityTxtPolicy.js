// @typecheck strict

const SECURITY_TXT_CHECK = 'CRA-AnnexI-II5-disclosure-policy';

/** @param {NodeJS.ProcessEnv} [env] */
function policyOrgId(env = process.env) {
    return (env.SECURITY_TXT_POLICY_ORG_ID || '').trim() || 'default';
}

/** @param {string} orgId */
function isSecurityTxtPolicyOrg(orgId) {
    return orgId === policyOrgId();
}

/** @param {string} orgId @param {ReadonlySet<string>} active */
function canFixSecurityTxt(orgId, active) {
    return isSecurityTxtPolicyOrg(orgId) && active.has('CRA');
}

module.exports = { policyOrgId, isSecurityTxtPolicyOrg, canFixSecurityTxt, SECURITY_TXT_CHECK };
