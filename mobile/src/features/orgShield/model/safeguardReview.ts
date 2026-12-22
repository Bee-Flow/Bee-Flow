import type { useTranslation } from '@/core/i18n';

import type { ShieldFields } from './types';
import { policyWrite } from './writePolicy';

type Translate = ReturnType<typeof useTranslation>;
interface Review {
    t: Translate;
    fields: ShieldFields;
    changed: (name: string) => boolean;
}

function patternReview({ t, fields, changed }: Review) {
    const notes: string[] = [];
    if (changed('scope')) {
        if (!fields.scope.userInput) notes.push(t('privacy_compliance.risk_inputs', 'Pattern checks on messages to AI are off. Automation inputs may go unchecked.'));
        if (!fields.scope.agentOutput) notes.push(t('privacy_compliance.risk_outputs', 'Pattern checks on AI replies are off. Automation output may go unchecked.'));
        if (fields.scope.userInput && fields.scope.agentOutput) notes.push(t('privacy_compliance.directions_both', 'Check patterns in messages and replies.'));
    }
    if (changed('action') || changed('collectionIds')) {
        const n = fields.collectionIds.length;
        if (!n) notes.push(t('privacy_compliance.rules_none', 'No pattern collection will be used.'));
        else if (fields.action === 'redact') notes.push(t('privacy_compliance.rules_hide', 'Hide matches from the selected collections ({n}).', { n }));
        else notes.push(t('privacy_compliance.rules_stop', 'Block matches from the selected collections ({n}).', { n }));
    }
    return notes;
}

function incompleteReview({ t, fields, changed }: Review) {
    const notes: string[] = [];
    if (changed('piiFailureMode')) notes.push(fields.piiFailureMode === 'fail_open'
        ? t('privacy_compliance.risk_waive', 'The detector can let unchecked messages through if it fails.') : t('privacy_compliance.risk_block', 'Sending stops if the detector fails.'));
    if (changed('dlpFailureMode')) notes.push(fields.dlpFailureMode === 'fail_open'
        ? t('privacy_compliance.risk_notebook', 'Notebook AI may process incompletely checked content.') : t('privacy_compliance.strict_notebook', 'Notebook AI stops when a check fails.'));
    if (changed('attachmentLargeInputPolicy')) notes.push(fields.attachmentLargeInputPolicy === 'fail_open'
        ? t('privacy_compliance.risk_upload', 'Uploads use only checked pages. Automations may continue with partially checked content.') : t('privacy_compliance.strict_upload', 'Oversized uploads are blocked.'));
    return notes;
}

function outboundReview({ t, fields, changed }: Review) {
    const notes: string[] = [];
    if (changed('dlpAllowlistedHosts')) {
        const n = fields.dlpAllowlistedHosts.length;
        notes.push(n ? t('privacy_compliance.risk_trust', 'External-only checks can skip {n} trusted hosts and their subdomains.', { n }) : t('privacy_compliance.remove_trust', 'The trusted model host list is empty.'));
    }
    if (changed('webSearchGuardPiiCategories')) {
        const n = fields.webSearchGuardPiiCategories.length;
        notes.push(n ? t('privacy_compliance.search_override', 'Use a separate list of {n} data types for web searches and additional tool checks.', { n }) : t('privacy_compliance.search_inherit', 'Search checks will follow the detection categories.'));
    }
    if (changed('toolPiiPolicy')) notes.push(t('privacy_compliance.review_hidden', 'Review which data connected tools may receive.'));
    return notes;
}

/** State the consequences of risky changes, including a previously saved draft. */
export function safeguardReview(base: Record<string, unknown>, fields: ShieldFields, t: Translate) {
    const activating = fields.enabled && base.enabled !== true;
    const saved = activating && Array.isArray(base.draftFields) ? base.draftFields : [];
    const patch = policyWrite(base, fields);
    const changed = (key: string) => Object.hasOwn(patch, key) || saved.includes(key);
    const review = { t, fields, changed };
    const notes = [...patternReview(review), ...incompleteReview(review), ...outboundReview(review)];
    if (changed('piiDetectionCategories')) notes.push(t('privacy_compliance.review_detection', 'Built-in data types selected for detection · {n}', { n: fields.piiCategories.length }));
    if (changed('applyToAutomations') && !fields.applyToAutomations) notes.push(t('privacy_compliance.review_automations', 'Organisation checks for automations will stop.'));
    if (changed('privacy_scan_knowledge_bases') && !fields.scanKnowledgeBases) notes.push(t('privacy_compliance.review_kb', 'New knowledge base documents can be stored without this check.'));
    if (changed('showRawPayload') && fields.showRawPayload && fields.piiAction === 'tokenize') {
        notes.push(t('privacy_compliance.review_raw', 'People with access to a conversation can see the original values.'));
    }
    return notes.map((note) => '• ' + note);
}
