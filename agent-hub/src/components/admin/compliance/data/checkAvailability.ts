import type { useComplianceControls } from '@/api/queries/complianceControls';

export type CheckPolicy = Pick<ReturnType<typeof useComplianceControls>, 'controls' | 'failed'>;

const ISO_SECTIONS = new Set(['iso', 'soa', 'risks', 'policies', 'audits', 'training', 'connectors']);
const FRAMEWORKS_BY_SECTION: Readonly<Record<string, string>> = {
    aia: 'AIA', cra: 'CRA', custom: 'CUSTOM', dora: 'DORA', eaa: 'EAA', machinery: 'MACHINERY',
    nis2: 'NIS2', pld: 'PLD', data_act: 'DATA_ACT', portability: 'DATA_ACT', vulnerabilities: 'CRA',
};

export function licensedFramework(policy: CheckPolicy | undefined, regulation: string) {
    if (!policy) return true;
    return !policy.failed && policy.controls?.frameworks.some(row => row.regulation === regulation && row.locked === null) === true;
}

export function licensedSection(policy: CheckPolicy | undefined, section: string) {
    if (ISO_SECTIONS.has(section)) return licensedFramework(policy, 'ISO27001');
    const regulation = FRAMEWORKS_BY_SECTION[section];
    return !regulation || licensedFramework(policy, regulation);
}

/** Outside the management hub, a caller without a policy keeps its own controls.
 * Within the hub a failed, pending or inactive policy must never offer a new run.
 * A shared result may still be current for a different, enabled framework. */
export function checkPauseReason(
    policy: CheckPolicy | undefined,
    t: (key: string, fallback: string) => string,
    regulation?: string | null,
) {
    if (!policy) return null;
    if (policy.failed) return t('compliance.controls_unknown', 'Could not verify access');
    const { controls } = policy;
    if (!controls) return t('compliance.controls_loading', 'Reading check status…');
    if (regulation) {
        const row = controls.frameworks.find(item => item.regulation === regulation);
        if (!row || row.locked) return t('privacy_compliance.framework_unavailable', 'Framework unavailable');
        if (!controls.enabled) return t('compliance.controls_off', 'Checks paused');
        return row.active ? null : t('privacy_compliance.framework_paused_label', 'Framework paused');
    }
    if (!controls.enabled) return t('compliance.controls_off', 'Checks paused');
    return controls.frameworks.some(row => row.active) ? null : t('privacy_compliance.no_frameworks', 'No frameworks active');
}
