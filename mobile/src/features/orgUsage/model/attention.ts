/**
 * The Overview's "needs attention" card: dormant seats, published Studio kinds
 * nobody used, and calls without a model name. Ported from agent-hub
 * overview/attention.ts; `attention.lockstep.test.ts` runs both on one input.
 */

import type { TranslateFn } from '@/core/i18n';

import type { AdoptionStudio, AdoptionSummary } from './adoptionTypes';
import { fInt, fMoney, isUnknownModel } from './format';
import { kindLabel, usageNoun } from './kinds';
import type { ReportTabId } from './tabs';

export interface AttentionRow {
    id: string;
    /** warn: something to act on; note: something to know. */
    tone: 'warn' | 'note';
    text: string;
    moreLabel: string;
    tab: ReportTabId;
    subTab?: string;
}

/** The slice of the model report the card reads. */
export interface ModelCost {
    model: string | null;
    calls: number;
    cost: number;
}

export interface AttentionInput {
    summary: AdoptionSummary | null;
    studio: AdoptionStudio | null;
    models: readonly ModelCost[];
    isCustomerView: boolean;
    currency: string;
    t: TranslateFn;
}

/** How many Studio rows the card lists before it leaves the rest to the Adoption tab. */
const MAX_STUDIO_ROWS = 3;

function dormantRow(summary: AdoptionSummary | null, t: TranslateFn): AttentionRow[] {
    const m = summary?.members;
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

function studioRows(studio: AdoptionStudio | null, t: TranslateFn): AttentionRow[] {
    return (studio?.kinds ?? [])
        .filter((k) => k.published > 0 && k.usage && k.usage.events === 0)
        .slice(0, MAX_STUDIO_ROWS)
        .map((k): AttentionRow => {
            const kind = kindLabel(k.kind, t).toLowerCase();
            const noun = usageNoun(k.usage?.label ?? '', t);
            return {
                id: `studio-${k.kind}`,
                tone: 'warn',
                text: t('usage.ov_att_unused', '{n} published {kind} had no {noun} in this period.', { n: fInt(k.published), kind, noun }),
                moreLabel: t('usage.ov_review_kind', 'Review {kind}', { kind }),
                tab: 'adoption',
                subTab: 'studio',
            };
        });
}

function unknownModelRow(models: readonly ModelCost[], currency: string, t: TranslateFn): AttentionRow[] {
    const rows = models.filter((m) => isUnknownModel(m.model));
    const calls = rows.reduce((s, m) => s + (Number(m.calls) || 0), 0);
    if (calls <= 0) return [];
    const params = { n: fInt(calls), cost: fMoney(rows.reduce((s, m) => s + m.cost, 0), currency) };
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

export function attentionRows({ summary, studio, models, isCustomerView, currency, t }: AttentionInput): AttentionRow[] {
    return [
        ...dormantRow(summary, t),
        ...studioRows(studio, t),
        ...(isCustomerView ? [] : unknownModelRow(models, currency, t)),
    ];
}
