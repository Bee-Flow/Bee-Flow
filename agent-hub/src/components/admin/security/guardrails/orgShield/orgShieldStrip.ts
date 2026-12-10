import type { LucideIcon } from 'lucide-react';

import { ACTIVITY_TAB, PIPELINE_TAB_IDS, TABS } from './orgShieldTabs';
import { ownDataSummary } from './ownData/ownDataCopy';
import { builtInOnly } from './ownData/ownDataModel';
import type { CustomDataType } from './ownData/ownDataModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import { presetFor } from '@/components/privacy/PiiSensitivityPicker';

/**
 * The path strip's items, each carrying its own read-out.
 *
 * A pure module (no JSX, no React) so "what does each step say, and when is
 * it amber" is unit-tested on data rather than through a rendered editor.
 *
 * ── Why each read-out comes from where it does ────────────────────────────
 * The strip is visible from every pane, so it must never disagree with the
 * pane it names. Overview reads the SAME posture count as the Overview's
 * review list; step 1 counts only the built-in kinds, like the matrix; step 2
 * is the Your own data pane's own summary. Nothing here invents a number.
 */

type StripTone = 'warn';

export interface StripItem {
    id: string;
    label: string;
    Icon: LucideIcon;
    /** 1–4 on the path; absent on the two standalone pills. */
    step?: number;
    summary?: string;
    summaryTone?: StripTone;
    disabled: boolean;
    inPipeline: boolean;
}

/** The shield fields the read-outs look at (a slice of `useOrgShield().fields`). */
interface StripFields {
    enabled?: boolean;
    scanChatModel?: boolean;
    piiCategories?: readonly string[];
    piiConfidenceThreshold?: number;
    piiAction?: string;
    dlpEnabled?: boolean;
    customDataTypes?: readonly CustomDataType[];
    toolPiiPolicy?: { external?: { blockCategories?: readonly string[] } } | null;
}

export interface StripInput {
    f: StripFields;
    /** How many built-in kinds exist (the matrix's row count). */
    total: number;
    posture: { review?: number; attention?: number } | null;
    licence: { canTokenizePii?: boolean; canUseCustomData?: boolean };
    guard: { configured?: boolean; reachable?: boolean } | null;
    /** The licence that unlocks What happened; without it the pill has no read-out. */
    canSeeActivity: boolean;
    showActivityTab: boolean;
    t: TranslateFn;
}

interface ReadOut { text?: string; tone?: StripTone }

/** The window What happened opens on (its default range), and so what its pill promises. */
const ACTIVITY_DAYS = 30;

const SEP = ' · ';

function overviewReadOut({ posture, t }: StripInput): ReadOut {
    const review = posture?.review ?? 0;
    if (review === 0) return { text: t('admin.shield_summary_all_clear', 'all clear') };
    // Amber only for real problems. An optional safeguard that is off still
    // counts towards the list, but must not make the strip look alarmed.
    return {
        text: t('shield_shell.summary_review', '{n} to review', { n: review }),
        tone: (posture?.attention ?? 0) > 0 ? 'warn' : undefined,
    };
}

function detectionReadOut({ f, total, t }: StripInput): ReadOut {
    // The category list also carries the org's own type ids; counted here
    // they would read "23 of 21".
    const n = builtInOnly(f.piiCategories).length;
    const preset = presetFor(f.piiConfidenceThreshold);
    const strictness = preset
        ? t(`privacy.sensitivity_${preset.id}`, preset.label)
        : t('admin.shield_posture_custom_pct', 'Custom ({pct}%)', { pct: Math.round((f.piiConfidenceThreshold ?? 0.7) * 100) });
    // One string, so the preset name never becomes a second text node that
    // collides with the sensitivity cards' own labels. "{n} of {total}" without
    // a noun: the label above it already says what is counted, and the word
    // was what made the read-out truncate on a laptop.
    return {
        text: t('shield_shell.summary_kinds_of', '{n} of {total}', { n, total }) + SEP + strictness,
        // Shield on and nothing ticked: nothing is ever found.
        tone: n === 0 ? 'warn' : undefined,
    };
}

function processingReadOut({ f, licence, t }: StripInput): ReadOut {
    if (f.scanChatModel === false) return { text: t('shield_checks.scan_chat_model_off_short', 'AI scan off') };
    const tokenize = f.piiAction === 'tokenize';
    return {
        text: tokenize
            ? t('shield_shell.summary_replace', 'replace with placeholders')
            : t('admin.shield_summary_stopped', 'stopped'),
        // Stored 'tokenize' on a lapsed licence: the runtime stops instead.
        tone: tokenize && !licence.canTokenizePii ? 'warn' : undefined,
    };
}

function outboundReadOut({ f, t }: StripInput): ReadOut {
    const check = f.dlpEnabled && f.scanChatModel !== false
        ? t('admin.shield_summary_check_on', 'check on')
        : t('admin.shield_summary_check_off', 'no last check');
    // No kind held back from outside tools: whatever a connected app sends
    // leaves as it is. A setting, so it is known without any evidence.
    const toolsOpen = builtInOnly(f.toolPiiPolicy?.external?.blockCategories).length === 0;
    return toolsOpen
        ? { text: check + SEP + t('shield_shell.summary_tools_open', 'tools open'), tone: 'warn' }
        : { text: check };
}

function activityReadOut({ canSeeActivity, t }: StripInput): ReadOut {
    return canSeeActivity
        ? { text: t('shield_shell.summary_last_days', 'last {n} days', { n: ACTIVITY_DAYS }) }
        : {};
}

function readOutFor(id: string, input: StripInput): ReadOut {
    switch (id) {
    case 'overview': return overviewReadOut(input);
    case 'detection': return detectionReadOut(input);
    case 'owndata': return ownDataSummary(input.f.customDataTypes, {
        licensed: !!input.licence.canUseCustomData, guard: input.guard, t: input.t,
    });
    case 'processing': return processingReadOut(input);
    case 'outbound': return outboundReadOut(input);
    case 'activity': return activityReadOut(input);
    default: return {};
    }
}

export function buildStripItems(input: StripInput): StripItem[] {
    const tabs = input.showActivityTab ? [...TABS, ACTIVITY_TAB] : TABS;
    return tabs.map(({ id, labelKey, fallback, Icon }) => {
        const position = PIPELINE_TAB_IDS.indexOf(id);
        const { text, tone } = readOutFor(id, input);
        return {
            id,
            label: input.t(labelKey, fallback),
            Icon,
            step: position >= 0 ? position + 1 : undefined,
            summary: text,
            summaryTone: tone,
            // The control panes are meaningless while the shield is off;
            // disabling them says so instead of showing panes of inert
            // switches. Overview and What happened stay usable: history
            // exists even when the shield is off.
            disabled: id !== 'overview' && id !== 'activity' && !input.f.enabled,
            inPipeline: position >= 0,
        };
    });
}

export interface DirtyChip { id: string; label: string; Icon: LucideIcon; count: number }

/** The save bar's chips: one per step holding unsaved edits, named as on the strip. */
export function dirtyChips(stages: readonly { id: string; count: number }[], t: TranslateFn): DirtyChip[] {
    return stages.flatMap((stage) => {
        const tab = TABS.find(x => x.id === stage.id);
        return tab ? [{ id: stage.id, label: t(tab.labelKey, tab.fallback), Icon: tab.Icon, count: stage.count }] : [];
    });
}
