/**
 * "Saved, with notes" — said precisely enough to act on.
 *
 * The server clamps settings the org's plan does not allow, persists the
 * clamped value, and reports which fields it touched in `clamped_fields`. The
 * page used to render that as one of two sentences: a specific one about
 * Tokenize, or "some settings were adjusted to your plan limits" for
 * everything else. The second is the problem — an admin who has just changed
 * four things on two panes is told that one of them did not stick, and not
 * which. So they either re-check all four or, far more often, assume it was
 * fine.
 *
 * Pure so the wording can be unit-tested without a save.
 */

import type { TranslateFn } from '@/hooks/useTranslation';

interface ClampLabel {
    key: string;
    en: string;
    tab: string;
}

interface ClampSentence extends ClampLabel {
    loadKey: string;
    loadEn: string;
}

/** The parts of a save response this module reads. */
interface SaveResponse {
    ok?: boolean;
    clamped_fields?: string[] | null;
    termErrors?: unknown[] | null;
    typeErrors?: unknown[] | null;
    partialFailures?: string[] | null;
    config?: { piiDetectionAction?: string | null };
}

/** Payload field → the label the admin saw on the control, and its pane. */
const EXTERNAL_TOOLS: ClampLabel = {
    key: 'shield_management.external_plan_clamp',
    en: 'External tool rules are limited by the current plan',
    tab: 'settings',
};

const CLAMP_LABELS: Record<string, ClampLabel> = {
    piiDetectionAction: {
        key: 'admin.shield_clamp_action',
        en: 'Replace with placeholders — messages are stopped instead',
        tab: 'processing',
    },
    webSearchGuardEnabled: {
        key: 'admin.shield_clamp_web_guard',
        en: 'Protect web searches — switched back off',
        tab: 'outbound',
    },
    webSearchGuardPiiCategories: {
        key: 'admin.shield_clamp_web_guard_cats',
        en: 'the kinds withheld from web searches — emptied',
        tab: 'settings',
    },
    toolPiiPolicy: EXTERNAL_TOOLS,
    'toolPiiPolicy.external': EXTERNAL_TOOLS,
    customDataTests: {
        key: 'shield_management.custom_tests_plan_clamp',
        en: 'Custom data test examples are limited by the current plan',
        tab: 'owndata',
    },
};

/**
 * Clamps that read as a sentence of their own rather than as an item in the
 * "Your plan does not include: …" list. "Your own data" is one: on a plan
 * without it the server keeps the stored types and refuses every change
 * except removing a migrated one, so what the admin needs to hear is that
 * their edits there did not land, not which sub-setting was emptied.
 *
 * The sentence names the kinds of data, not the tab: the never-hidden list
 * on the same tab is saved on every plan.
 */
const CLAMP_SENTENCES: Record<string, ClampSentence> = {
    customDataTypes: {
        key: 'shield_data.clamp_saved_types',
        en: 'Your own kinds of data can only be changed with Enterprise. Your changes to them were not saved.',
        loadKey: 'shield_data.clamp_load_types',
        loadEn: 'Your own kinds of data can only be changed with Enterprise.',
        tab: 'owndata',
    },
};

/**
 * @param {string[]} fields  `clamped_fields` from the save response
 * @returns {{ text: string, tabs: string[] }} the sentence, and which panes it
 *   concerns so the caller can offer a jump
 */
export function describeClamps(fields: string[] | null | undefined, t: TranslateFn) {
    const known = (fields || []).map(f => CLAMP_LABELS[f]).filter(Boolean);
    const sentences = (fields || []).map(f => CLAMP_SENTENCES[f]).filter(Boolean);

    // A field the server clamped that this build has no label for — a newer
    // server against an older client. Say that plainly rather than silently
    // reporting a clean save.
    const unknown = (fields || []).length - known.length - sentences.length;

    const parts = known.map(entry => t(entry.key, entry.en));
    if (unknown > 0) {
        parts.push(t('admin.shield_clamp_other', '{n} other settings', { n: unknown }));
    }

    const extra = sentences.map(e => t(e.key, e.en));
    const tabs = [...new Set([...known, ...sentences].map(e => e.tab))];

    if (parts.length === 0 && extra.length === 0) {
        return { text: t('admin.shield_clamp_generic', 'Saved. Some settings were adjusted to your plan limits.'), tabs: [] };
    }
    if (parts.length === 0) {
        return {
            text: [t('shield_data.clamp_saved_lead', 'Saved, with notes.'), ...extra].join(' '),
            tabs,
        };
    }

    return {
        text: [t('shield_management.admin_shield_clamp_lead',
            'Saved with notes. Some choices are limited by the current plan. {what}.',
            { what: parts.join('; ') }), ...extra].join(' '),
        tabs,
    };
}

/** The same list, for the read path — the settings are already clamped on load. */
export function describeClampsOnLoad(fields: string[] | null | undefined, t: TranslateFn) {
    const known = (fields || []).map(f => CLAMP_LABELS[f]).filter(Boolean);
    const extra = (fields || []).map(f => CLAMP_SENTENCES[f]).filter(Boolean).map(e => t(e.loadKey, e.loadEn));
    if (known.length === 0) {
        return extra.length
            ? extra.join(' ')
            : t('admin.shield_clamp_load_generic', 'Some settings are limited by your current plan.');
    }
    return [t('admin.shield_clamp_load',
        'Your plan does not include: {what}. What you see here is what is in force.',
        { what: known.map(e => t(e.key, e.en)).join('; ') }), ...extra].join(' ');
}

const listOf = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);

/**
 * A successful PUT's response → the message the page shows, and the result
 * the editor hands to its toast.
 *
 * Three ways a save lands "with notes", in the order they are reported: a
 * setting the plan clamped, one of the org's own types the server refused
 * (`typeErrors`), and a legacy custom term it refused (`termErrors`, kept for
 * one release). Each is a partial success: the valid rest was saved, and a
 * plain "Saved." would let an admin believe the refused part is in force.
 *
 * @returns {{ message: object, result: object, clampedAction: string|null }}
 */
export function describeSaveResult(data: SaveResponse | null | undefined, t: TranslateFn) {
    const clamped = listOf(data?.clamped_fields);
    const termErrors = listOf(data?.termErrors);
    const typeErrors = listOf(data?.typeErrors);
    const partialFailures = listOf(data?.partialFailures);
    const result = { ok: true, clamped, termErrors, typeErrors, partialFailures };
    const { notices, tabs } = saveNotices(result, data?.ok === false, t);
    return {
        message: notices.length
            ? { type: 'warning', text: notices.join(' '), tabs: [...tabs] }
            : { type: 'success', text: t('admin.guard_saved', 'Saved.') },
        result,
        clampedAction: clamped.length ? data?.config?.piiDetectionAction || null : null,
    };
}


function saveNotices({ clamped, termErrors, typeErrors, partialFailures }: {
    clamped: string[];
    termErrors: unknown[];
    typeErrors: unknown[];
    partialFailures: string[];
}, rejected: boolean, t: TranslateFn) {
    const notices: string[] = [];
    const tabs = new Set<string>();
    if (partialFailures.length || (rejected && !termErrors.length && !typeErrors.length)) notices.push(t('privacy_compliance.partial_save', 'Some changes could not be applied. Review the saved policy before relying on these settings.'));
    if (clamped.length) {
        const clamp = describeClamps(clamped, t);
        notices.push(clamp.text);
        for (const tab of clamp.tabs) tabs.add(tab);
    }
    if (typeErrors.length) {
        notices.push(t('shield_data.save_type_errors',
            'Saved, with notes. {n} of your own types were refused and are not in force. They are marked under Your own data.',
            { n: typeErrors.length }));
        tabs.add('owndata');
    }
    if (termErrors.length) notices.push(t('admin.shield_terms_rejected',
        'Saved, with notes. {n} of your own words or patterns were refused and are NOT in force — the offending rows are marked below.',
        { n: termErrors.length }));
    return { notices, tabs };
}
