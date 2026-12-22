// @typecheck strict

const { byId } = require('../../compliance/frameworks');
const { isSecurityTxtPolicyOrg } = require('../../compliance/securityTxtPolicy');
const { FrameworkAccessError } = require('../../compliance/frameworkPolicyErrors');

const RESTRICTED_FIELDS = {
    GDPR: ['legal_bases', 'privacy_notice_url', 'datatable_review_days', 'project_retention_days', 'ropa_reviewed_at', 'ropa_reviewed_by'],
    AIA: ['ai_literacy_material_url', 'ai_literacy_confirmed_at', 'ai_content_marking_enabled', 'ai_content_marking_footer',
        'ai_content_marking_enabled_at', 'ai_content_marking_enabled_by'],
    NIS2: ['nis2_entity_class', 'nis2_registration_reference', 'nis2_registered_at', 'nis2_authority_channel',
        'nis2_csirt_contact', 'nis2_board_training_at'],
    CRA: ['cra_role', 'cra_reporting_channel', 'psirt_contact_email', 'vuln_disclosure_url',
        'security_txt_policy_enabled', 'support_policy_url', 'support_end_date', 'security_update_channel'],
    DATA_ACT: ['data_act_provider_role', 'notice_period_days', 'exit_procedure_tested_at', 'exit_procedure_tested_by'],
    EAA: ['accessibility_statement_url', 'accessibility_conformance_level', 'accessibility_conformance_at'],
    DORA: ['incident_customer_contacts', 'dora_customer_notice_hours', 'dora_contract_clauses_confirmed_at',
        'dora_contract_clauses_confirmed_by', 'dora_contract_template_url'],
    MACHINERY: ['machinery_manual_subjects'],
};

class SecurityTxtHostError extends Error {
    constructor() {
        super('Only the organisation designated to manage this host can publish security.txt.');
        this.status = 403;
        this.body = { error: 'security_txt_host_required' };
    }
}

/** @param {string} orgId @param {ReadonlySet<string>} licensed @param {Record<string, unknown>} patch */
function assertSettingsAccess(orgId, licensed, patch) {
    for (const [regulation, fields] of Object.entries(RESTRICTED_FIELDS)) {
        if (!licensed.has(regulation) && fields.some(key => Object.hasOwn(patch, key))) throw new FrameworkAccessError(regulation);
    }
    if (Object.hasOwn(patch, 'security_txt_policy_enabled') && !isSecurityTxtPolicyOrg(orgId)) throw new SecurityTxtHostError();
}

/** @param {string} id @param {ReadonlySet<string>} licensed */
function licensedFrameworkId(id, licensed) {
    const regulation = byId(id)?.regulation;
    return !!regulation && licensed.has(regulation);
}

/** @param {Record<string, any>} settings @param {ReadonlySet<string>} licensed */
function redactSelections(settings, licensed) {
    if (Array.isArray(settings.enabled_frameworks)) {
        settings.enabled_frameworks = settings.enabled_frameworks.filter(id => licensedFrameworkId(id, licensed));
    }
    if (!settings.framework_relevance || typeof settings.framework_relevance !== 'object') return;
    const { meta, ...values } = settings.framework_relevance;
    /** @param {Record<string, unknown>} source */
    const filter = source => Object.fromEntries(Object.entries(source).filter(([id]) => licensedFrameworkId(id, licensed)));
    settings.framework_relevance = { ...filter(values), meta: filter(meta || {}) };
}

/** @param {string} orgId @param {ReadonlySet<string>} licensed @param {Record<string, any>} settings */
function redactSettings(orgId, licensed, settings) {
    const visible = { ...settings };
    for (const [regulation, fields] of Object.entries(RESTRICTED_FIELDS)) {
        if (!licensed.has(regulation)) for (const key of fields) delete visible[key];
    }
    if (!isSecurityTxtPolicyOrg(orgId)) delete visible.security_txt_policy_enabled;
    redactSelections(visible, licensed);
    return visible;
}

module.exports = { assertSettingsAccess, redactSettings, SecurityTxtHostError };
