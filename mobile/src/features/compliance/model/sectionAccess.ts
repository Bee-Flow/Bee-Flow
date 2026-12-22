import { frameworkIdOf, sectionById } from './sections';
import type { ComplianceControls } from '../api/controls';

/** An organisation has either a verified policy or a pending one (null).
 * Standalone deployments omit the policy and use their existing hub gate.
 */
export type SectionPolicy = ComplianceControls | null | undefined;

const ISO_REGISTERS = new Set([
    'soa', 'risks', 'policies', 'audits', 'training', 'connectors',
    'reviews', 'ncs', 'objectives', 'personnel', 'obligations',
]);

export function requiredFramework(raw: string): string | null {
    const section = sectionById(raw);
    const id = section?.id ?? raw;
    if (ISO_REGISTERS.has(id)) return 'iso27001';
    if (id === 'portability') return 'data_act';
    if (id === 'vulnerabilities') return 'cra';
    return section?.regulation ? frameworkIdOf(section) : null;
}

export function canOpenSection(id: string, policy: SectionPolicy) {
    const framework = requiredFramework(id);
    return !framework || policy === undefined || policy?.frameworks.some((entry) => entry.id === framework && entry.locked === null) === true;
}

export function pausedSection(id: string, policy: SectionPolicy) {
    if (!policy || sectionById(id)?.view !== 'checks') return false;
    const framework = requiredFramework(id);
    return !policy.enabled || !policy.frameworks.some((entry) => entry.id === framework && entry.active);
}
