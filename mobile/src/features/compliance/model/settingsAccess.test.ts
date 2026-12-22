import { settingsAccess } from './settingsAccess';
import { readControls } from '../api/controls';

function access(allowed: string[], publish = false) {
    return settingsAccess(readControls({
        organizationId: 'oak', enabled: false, revision: 'ab'.repeat(32),
        canPublishSecurityTxt: publish, canManage: true,
        frameworks: ['gdpr', 'aia', 'cra', 'nis2', 'dora'].map((id) => ({
            id, locked: allowed.includes(id) ? null : 'ceiling', enabled: false, active: false,
        })),
    }, 'oak'), false);
}

it('keeps only permitted edits through an entitlement change while checks are paused', () => {
    const edits = { dpo_name: 'Dee', legal_bases: ['consent'], ai_content_marking_enabled: true, psirt_contact_email: 'info@example.org' };
    expect(access(['gdpr', 'aia', 'cra']).editable(edits)).toEqual(edits);
    expect(access(['aia']).editable(edits)).toEqual({ dpo_name: 'Dee', ai_content_marking_enabled: true });
    expect(access(['gdpr']).groups.map((group) => group.id)).toEqual(['general']);
});

it('requires CRA and the explicit publishing right together even if the group is folded open', () => {
    const edit = { security_txt_policy_enabled: true };
    expect(access(['cra']).editable(edit)).toEqual({});
    expect(access(['gdpr'], true).editable(edit)).toEqual({});
    expect(access(['cra'], true).editable(edit)).toEqual(edit);
});

it('keeps only general settings without verified controls in an organisation', () => {
    const edits = { dpo_name: 'Dee', memory_retention_enabled: true, default_retention_days: '90', cra_role: 'manufacturer' };
    expect(settingsAccess(null, false).editable(edits)).toEqual({ dpo_name: 'Dee' });
});
