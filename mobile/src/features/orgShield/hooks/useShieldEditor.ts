/** Keep the initial policy revision with the local edits until the user saves or discards them. */

import { useState } from 'react';

import { useAccess } from '@/core/access';
import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useConfirm } from '@/shared/patterns';
import { useToast } from '@/shared/ui';

import { useSaveShield } from './mutations';
import { useShieldDoc } from './queries';
import { describeClamps } from '../model/clamps';
import { buildPayload, deepEqual, dirtyStages, normaliseDoc } from '../model/fields';
import { safeguardReview } from '../model/safeguardReview';
import type { ShieldDoc, ShieldFields, ShieldSaveResult } from '../model/types';
import { policyWrite } from '../model/writePolicy';

export interface SaveNotice {
    text: string;
    tabs: string[];
}

interface Draft {
    base: Record<string, unknown>;
    fields: ShieldFields;
}

const draftOf = (doc: ShieldDoc): Draft => ({ base: doc.raw, fields: normaliseDoc(doc.raw) });

function noticeFor(result: ShieldSaveResult, t: ReturnType<typeof useTranslation>): SaveNotice | null {
    if (result.partialFailures.length || result.typeErrors.length) {
        return {
            text: t('privacy_compliance.partial_save', 'Some changes could not be applied. Review the saved policy before relying on these settings.'),
            tabs: [],
        };
    }
    if (result.clampedFields.length > 0) return describeClamps(result.clampedFields, t);
    if (result.termErrors.length > 0) {
        return {
            text: t('admin.shield_terms_rejected', 'Saved, with notes. {n} of your own words or patterns were refused and are NOT in force — the offending rows are marked below.', { n: result.termErrors.length }),
            tabs: ['detection'],
        };
    }
    return null;
}

function useReviewPolicy(orgId: string | null) {
    const t = useTranslation();
    const confirm = useConfirm();
    const org = useAccess().organization?.name || orgId || '';
    return async ({ base, fields }: Draft, remove: boolean) => {
        if (remove) return confirm({
            title: t('privacy_compliance.discard_draft', 'Discard draft'),
            message: t('privacy_compliance.discard_saved', 'Discard the saved draft for {org}? The previous settings will be kept and Privacy Shield will stay off.', { org }),
            confirmLabel: t('privacy_compliance.discard_draft', 'Discard draft'),
        });
        const versioned = Object.hasOwn(base, 'revision');
        if (base.enabled === true && !fields.enabled) return confirm({
            title: versioned ? t('privacy_compliance.pause_for', 'Turn off Privacy Shield for {org}?', { org })
                : t('mobile.orgShield.off_confirm_title', 'Turn protection off for everyone?'),
            message: t('privacy_compliance.disable_info', 'New organisation checks and masking will stop. You can turn Privacy Shield back on here. Personal, workflow and platform rules still apply.'),
            confirmLabel: t('mobile.orgShield.off_confirm_label', 'Turn off and save'),
        });
        if (!versioned) return true;
        const summary = fields.enabled
            ? t('privacy_compliance.apply_review', 'Apply the selected rules to new checks for {org}. Review what is detected, hidden and blocked before confirming.', { org })
            : t('privacy_compliance.draft_review', 'Save these settings for {org}. They will take effect only after you turn Privacy Shield on.', { org });
        return confirm({
            title: fields.enabled && !base.enabled
                ? t('privacy_compliance.prepare_activation', 'Turn on Privacy Shield for {org}?', { org })
                : t('privacy_compliance.review_for', 'Review changes for {org}', { org }),
            message: [summary, ...safeguardReview(base, fields, t)].join('\n\n'),
            confirmLabel: fields.enabled ? t('privacy_compliance.apply_changes', 'Apply changes') : t('privacy_compliance.save_draft', 'Save draft'),
            tone: 'primary',
        });
    };
}

export function useShieldEditor(orgId: string | null) {
    const t = useTranslation();
    const { toast } = useToast();
    const review = useReviewPolicy(orgId);
    const doc = useShieldDoc(orgId);
    const save = useSaveShield(orgId);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [syncedFrom, setSyncedFrom] = useState<ShieldDoc | null>(null);
    const [conflict, setConflict] = useState(false);
    const [resync, setResync] = useState(false);
    const [notice, setNotice] = useState<SaveNotice | null>(null);
    const [termErrors, setTermErrors] = useState<ShieldSaveResult['termErrors']>([]);

    const snapshot = draft ? buildPayload(draft.base, normaliseDoc(draft.base)) : null;
    const payload = draft ? buildPayload(draft.base, draft.fields) : null;
    const dirty = Boolean(payload && snapshot && !deepEqual(payload, snapshot));

    // Follow the server while nothing is pending; after a save, always.
    const data = doc.data ?? null;
    if (data && data !== syncedFrom && (!dirty || resync)) {
        setSyncedFrom(data);
        setDraft(draftOf(data));
        setResync(false);
    }

    const set = (changes: Partial<ShieldFields>) =>
        setDraft((prev) => (prev && !save.isPending ? { ...prev, fields: { ...prev.fields, ...changes } } : prev));

    const discard = () => {
        if (data) setDraft(draftOf(data));
        setConflict(false);
        setNotice(null);
    };

    const reload = async () => {
        const response = await doc.refetch();
        if (response.isError || !response.data) return;
        setDraft(draftOf(response.data));
        setSyncedFrom(response.data);
        setNotice(null);
        setConflict(false);
        setTermErrors([]);
    };

    const submit = async (remove = false) => {
        if (!draft || save.isPending || !await review(draft, remove)) return;
        const body = remove ? { enabled: false, revision: draft.base.revision, discardDraft: true }
            : policyWrite(draft.base, draft.fields);
        setNotice(null);
        save.mutate(body, {
            onSuccess: (result) => {
                setResync(true);
                setTermErrors(result.termErrors);
                const next = noticeFor(result, t);
                setNotice(next);
                if (next) toast(t('admin.guard_saved_with_notes', 'Saved, with notes — see the message below.'), 'neutral');
                else if (result.config?.enabled === false) {
                    const text = result.config.hasDraft === true ? t('privacy_compliance.draft_saved', 'Draft saved. Privacy Shield is still off.')
                        : t('privacy_compliance.policy_paused', 'Privacy Shield is off for this organisation.');
                    toast(text, 'success');
                } else toast(t('admin.guard_saved', 'Saved successfully!'), 'success');
            },
            onError: (err) => {
                if (err && typeof err === 'object' && 'status' in err && err.status === 409) setConflict(true);
                else toast(describeError(err).message, 'error');
            },
        });
    };

    return {
        doc,
        fields: draft?.fields ?? null,
        set,
        dirty,
        dirtyStages: dirty ? dirtyStages(payload, snapshot) : [],
        discard,
        conflict,
        reload: () => void reload(),
        discardDraft: () => void submit(true),
        save: () => void submit(),
        saving: save.isPending,
        notice,
        termErrors,
    };
}

export type ShieldEditor = ReturnType<typeof useShieldEditor>;
