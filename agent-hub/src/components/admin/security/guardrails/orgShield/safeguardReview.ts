import { deepEqual } from '@/utils/deepEqual';
import type { TranslateFn } from '@/hooks/useTranslation';
import type useOrgShield from './useOrgShield';
import { readSafeguards, type SafeguardFields } from './safeguardFields';

type Shield = ReturnType<typeof useOrgShield>;

interface Review {
    fields: SafeguardFields;
    changed: (key: keyof SafeguardFields) => boolean;
    t: TranslateFn;
}

function patternReview({ fields, changed, t }: Review) {
    const notes: string[] = [];
    if (changed('collectionIds') || changed('action')) {
        const n = fields.collectionIds.length;
        if (!n) notes.push(t('privacy_compliance.rules_none', 'No pattern collection will be used.'));
        else if (fields.action === 'redact') notes.push(t('privacy_compliance.rules_hide', 'Hide matches from the selected collections ({n}).', { n }));
        else notes.push(t('privacy_compliance.rules_stop', 'Block matches from the selected collections ({n}).', { n }));
    }
    if (!changed('scope')) return notes;
    if (fields.scope.userInput && fields.scope.agentOutput) {
        notes.push(t('privacy_compliance.directions_both', 'Check patterns in messages and replies.'));
        return notes;
    }
    if (!fields.scope.userInput) notes.push(t('privacy_compliance.risk_inputs', 'Pattern checks on messages to AI are off. Automation inputs may go unchecked.'));
    if (!fields.scope.agentOutput) notes.push(t('privacy_compliance.risk_outputs', 'Pattern checks on AI replies are off. Automation output may go unchecked.'));
    return notes;
}

function failureReview({ fields, changed, t }: Review) {
    const notes: string[] = [];
    if (changed('piiFailureMode')) notes.push(fields.piiFailureMode === 'fail_open'
        ? t('privacy_compliance.risk_waive', 'The detector can let unchecked messages through if it fails.')
        : t('privacy_compliance.risk_block', 'Sending stops if the detector fails.'));
    if (changed('dlpFailureMode')) notes.push(fields.dlpFailureMode === 'fail_open'
        ? t('privacy_compliance.risk_notebook', 'Notebook AI may process incompletely checked content.')
        : t('privacy_compliance.strict_notebook', 'Notebook AI stops when a check fails.'));
    if (changed('attachmentLargeInputPolicy')) notes.push(fields.attachmentLargeInputPolicy === 'fail_open'
        ? t('privacy_compliance.risk_upload', 'Uploads use only checked pages. Automations may continue with partially checked content.')
        : t('privacy_compliance.strict_upload', 'Oversized uploads are blocked.'));
    return notes;
}

function outboundReview(shield: Shield, activating: boolean, { fields, changed, t }: Review) {
    const notes: string[] = [];
    if (changed('dlpAllowlistedHosts')) {
        const n = fields.dlpAllowlistedHosts.length;
        notes.push(n
            ? t('privacy_compliance.risk_trust', 'External-only checks can skip {n} trusted hosts and their subdomains.', { n })
            : t('privacy_compliance.remove_trust', 'The trusted model host list is empty.'));
        if (!activating && shield.saved) {
            const previous = readSafeguards(shield.saved).dlpAllowlistedHosts;
            notes.push(...trustChanges(previous, fields.dlpAllowlistedHosts, t));
        }
    }
    if (shield.capabilities.web_search_guard && changed('webSearchGuardPiiCategories')) {
        const ids = new Set(shield.categories.map(category => category.id));
        if (shield.capabilities.custom_data_types) shield.fields.customDataTypes.forEach(type => { ids.add(type.id); });
        const n = fields.webSearchGuardPiiCategories.filter(id => ids.has(id)).length;
        notes.push(n
            ? t('privacy_compliance.search_override', 'Use a separate list of {n} data types for web searches and additional tool checks.', { n })
            : t('privacy_compliance.search_inherit', 'Search checks will follow the detection categories.'));
    }
    return notes;
}

function trustChanges(previous: string[], current: string[], t: TranslateFn) {
    const added = current.filter(host => !previous.includes(host));
    const removed = previous.filter(host => !current.includes(host));
    const notes: string[] = [];
    if (added.length) notes.push(t('shield_safeguards.added_trust', '{n} model hosts will be trusted.', { n: added.length }));
    if (removed.length) notes.push(t('shield_safeguards.removed_trust', '{n} model hosts will no longer be trusted.', { n: removed.length }));
    return notes;
}

/** Review the controls that take effect, including the values already saved in a draft. */
export function reviewSafeguards(shield: Shield, t: TranslateFn) {
    const { saved, fields: form } = shield;
    if (!saved) return [];
    const fields = form.safeguards;
    const activating = saved.enabled === false && form.enabled;
    const previous = readSafeguards(saved);
    const changed = (key: keyof SafeguardFields) => activating || !deepEqual(fields[key], previous[key]);
    const review = { fields, changed, t };
    return [...patternReview(review), ...failureReview(review), ...outboundReview(shield, activating, review)];
}
