import type { CheckPolicy } from '../../data/checkAvailability';
import { SETTINGS_GROUPS } from './settingsFields';

export function visibleSettingsGroups(policy: CheckPolicy | undefined) {
    if (!policy) return SETTINGS_GROUPS;
    const controls = policy.failed ? null : policy.controls;
    const licensed = new Set(controls?.frameworks.filter(row => row.locked === null).map(row => row.id));
    return SETTINGS_GROUPS.flatMap(group => {
        if (group.id !== 'general' && (!group.framework || !licensed.has(group.framework))) return [];
        const fields = group.fields.filter(field => {
            if (field.name === 'default_retention_days') return false;
            if (field.name === 'security_txt_policy_enabled') return controls?.canPublishSecurityTxt === true;
            return true;
        });
        return [{ ...group, fields }];
    });
}
