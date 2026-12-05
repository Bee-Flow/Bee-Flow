// GENERATED from agent-hub/src/pages/settings/usage/overview/attentionText.ts by scripts/gen-shared-mirror.mjs — do not edit
// The two "needs attention" sentences that read plain figures: dormant seats and
// calls without a model name. Pure and light, so the phone mirrors them; the
// callers hand in the number formatters.

import type { TranslateFn } from '@/core/i18n';

export interface AttentionNote {
    id: string;
    /** warn: something to act on; note: something to know. */
    tone: 'warn' | 'note';
    text: string;
    moreLabel: string;
    tab: 'adoption' | 'spend';
    subTab: string;
}

type IntFormat = (n: number) => string;

export function dormantNote(members: { dormant?: number | null; total: number } | null | undefined, t: TranslateFn, fInt: IntFormat): AttentionNote[] {
    const m = members;
    if (!m || !m.dormant || m.dormant <= 0) return [];
    const params = { n: fInt(m.dormant), total: fInt(m.total) };
    return [{
        id: 'dormant',
        tone: 'warn',
        text: m.dormant === 1
            ? t('usage.ov_att_dormant_one', '{n} of {total} seats has not signed in for more than 30 days.', params)
            : t('usage.ov_att_dormant', '{n} of {total} seats have not signed in for more than 30 days.', params),
        moreLabel: t('usage.ov_see_who', 'See who'),
        tab: 'adoption',
        subTab: 'people',
    }];
}

/** `cost` is the calls' price already formatted. */
export function unknownModelNote(calls: number, cost: string, t: TranslateFn, fInt: IntFormat): AttentionNote[] {
    if (calls <= 0) return [];
    const params = { n: fInt(calls), cost };
    return [{
        id: 'unknown-model',
        tone: 'note',
        text: calls === 1
            ? t('usage.ov_att_unknown_one', '{n} call carries no model name and is priced at {cost}.', params)
            : t('usage.ov_att_unknown', '{n} calls carry no model name and are priced at {cost}.', params),
        moreLabel: t('usage.ov_check_models', 'Check models'),
        tab: 'spend',
        subTab: 'models',
    }];
}
