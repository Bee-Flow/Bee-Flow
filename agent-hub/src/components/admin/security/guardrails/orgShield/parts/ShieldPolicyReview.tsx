import { PolicyReview } from '@/components/admin/privacyCompliance/PolicyControls';
import type { TranslateFn } from '@/hooks/useTranslation';
import type useOrgShield from '../useOrgShield';
import { categoryRuleReview } from '../categoryRuleReview';
import { FIELD_STAGE } from '../orgShieldDirty';
import { reviewSafeguards } from '../safeguardReview';
import { dirtyChips } from '../orgShieldStrip';
import { shieldDisableInfo } from './ShieldLanding';

export type ReviewAction = 'apply' | 'discard';
type Shield = ReturnType<typeof useOrgShield>;

function reviewDetail(shield: Shield, action: ReviewAction | null, organisation: string, t: TranslateFn) {
    const params = { org: organisation };
    if (action === 'discard') return {
        label: t('privacy_compliance.discard_draft', 'Discard draft'),
        effect: t('privacy_compliance.discard_saved', 'Discard the saved draft for {org}? The previous settings will be kept and Privacy Shield will stay off.', params),
        danger: true,
    };
    if (shield.saved?.enabled && !shield.fields.enabled) return {
        label: t('privacy_compliance.disable_save', 'Turn off and save'),
        effect: shieldDisableInfo(t),
        danger: true,
    };
    if (!shield.saved?.enabled && shield.fields.enabled) return {
        label: t('shield_management.turn_on', 'Turn on and apply'),
        effect: t('shield_management.resume_effect', 'New scans will use the reviewed settings for {org}, including any saved draft changes.', params),
    };
    if (!shield.fields.enabled && shield.versioned) return {
        label: t('privacy_compliance.save_draft', 'Save draft'),
        effect: t('privacy_compliance.draft_review', 'Save these settings for {org}. They will take effect only after you turn Privacy Shield on.', params),
    };
    return {
        label: t('privacy_compliance.apply_changes', 'Apply changes'),
        effect: t('privacy_compliance.apply_review', 'Apply the selected rules to new checks for {org}. Review what is detected, hidden and blocked before confirming.', params),
    };
}

function reviewedChanges(shield: Shield, t: TranslateFn) {
    const { saved, fields: f } = shield;
    const changes: string[] = [];
    if (!saved) return changes;
    const status = (on: boolean) => on ? t('common.on', 'On') : t('common.off', 'Off');
    if (saved.enabled !== f.enabled) changes.push(t('shield_management.review_protection', 'Organisation protection will be {state}.', { state: status(f.enabled) }));
    if (saved.monitorIntegrations !== f.monitorIntegrations) changes.push(t('shield_management.review_apps', 'Scanning connected apps will be {state}.', { state: status(f.monitorIntegrations) }));
    const stages = [...shield.dirtyStages];
    if (!saved.enabled && f.enabled) {
        for (const field of shield.draftFields) {
            const id = FIELD_STAGE[field];
            if (id && !stages.some(stage => stage.id === id)) stages.push({ id, count: 0 });
        }
    }
    const labels = dirtyChips(stages, t).filter(stage => stage.id !== 'settings').map(stage => stage.label);
    return [...new Set([...changes, ...categoryRuleReview(shield, t), ...reviewSafeguards(shield, t), ...labels])];
}

export default function ShieldPolicyReview({ action, shield, organisation, onConfirm, onCancel, t }: {
    action: ReviewAction | null;
    shield: Shield;
    organisation: string;
    onConfirm: () => void;
    onCancel: () => void;
    t: TranslateFn;
}) {
    const { label, effect, danger } = reviewDetail(shield, action, organisation, t);
    return (
        <PolicyReview
            open={action !== null}
            title={action === 'discard' ? label : t('privacy_compliance.review_changes', 'Review changes')}
            organisation={organisation}
            changes={action === 'apply' ? reviewedChanges(shield, t) : []}
            confirmLabel={label}
            busy={shield.saving}
            danger={danger}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            <p className="m-0">{effect}</p>
        </PolicyReview>
    );
}
