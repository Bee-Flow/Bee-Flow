import type { SettingsForm } from './settings';
import { SETTING_GROUPS } from './settingsFields';
import type { ComplianceControls } from '../api/controls';

const GDPR_FIELDS = new Set(['legal_bases', 'privacy_notice_url', 'datatable_review_days', 'project_retention_days']);

/**
 * Availability follows the home organisation's licence even when checks
 * are paused. Keep the general fields shared by the different frameworks.
 * A standalone deployment without an organisation has no controls document.
 */
export function settingsAccess(controls: ComplianceControls | null, standalone: boolean) {
    const allowed = new Set(controls?.frameworks.filter((entry) => entry.locked === null).map((entry) => entry.id));
    const licensed = (id: string) => standalone || allowed.has(id);
    const canPublish = licensed('cra') && controls?.canPublishSecurityTxt === true;
    const groups = SETTING_GROUPS.filter((group) => group.id === 'general' || licensed(group.framework)).map((group) => ({
        ...group,
        fields: group.fields.filter((field) => {
            if (field.name === 'security_txt_policy_enabled') return canPublish;
            return !GDPR_FIELDS.has(field.name) || licensed('gdpr');
        }),
    }));
    const keys = new Set(groups.flatMap((group) => group.fields.map((field) => field.name)));
    if (controls?.canManage) keys.add('memory_retention_enabled');
    else keys.delete('default_retention_days');
    const editable = (edits: SettingsForm): SettingsForm =>
        Object.fromEntries(Object.entries(edits).filter(([key]) => keys.has(key)));
    return { groups, editable, canPublish };
}
