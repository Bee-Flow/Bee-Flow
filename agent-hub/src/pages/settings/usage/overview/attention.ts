// The "needs attention" rows of the Overview, derived from the data in front of
// us: nothing here is a fixed message, so a clean organisation shows no card.

import type { useTranslation } from '@/hooks/useTranslation';
import { fMoney, fInt } from '../adoption/format';
import { kindMeta, usageNoun } from '../adoption/kindMeta';
import type { ModelRow } from '../OverviewTab.types';
import { costOf, isUnknownModel } from '../spend/spendFormat';
import type { OverviewAdoption } from './adoptionData';
import { dormantNote, unknownModelNote } from './attentionText';

type T = ReturnType<typeof useTranslation>['t'];

export interface AttentionRow {
    id: string;
    /** warn: something to act on; note: something to know. */
    tone: 'warn' | 'note';
    text: string;
    moreLabel: string;
    tab: string;
    subTab?: string;
}

/** How many Studio rows the card lists before it leaves the rest to the Adoption tab. */
const MAX_STUDIO_ROWS = 3;

const dormantRow = (adoption: OverviewAdoption | null, t: T): AttentionRow[] => dormantNote(adoption?.summary?.members, t, fInt);

function studioRows(adoption: OverviewAdoption | null, t: T): AttentionRow[] {
    const kinds = adoption?.studio?.kinds ?? [];
    return kinds
        .filter(k => k.published > 0 && k.usage && k.usage.events === 0)
        .slice(0, MAX_STUDIO_ROWS)
        .map((k) => {
            const kind = kindMeta(k.kind, t).label.toLowerCase();
            const noun = usageNoun(k.usage!.label, t);
            return {
                id: `studio-${k.kind}`,
                tone: 'warn' as const,
                text: t('usage.ov_att_unused', '{n} published {kind} had no {noun} in this period.', { n: fInt(k.published), kind, noun }),
                moreLabel: t('usage.ov_review_kind', 'Review {kind}', { kind }),
                tab: 'adoption',
                subTab: 'studio',
            };
        });
}

function unknownModelRow(models: ModelRow[], currency: string, t: T): AttentionRow[] {
    const rows = models.filter(m => isUnknownModel(m.model));
    const calls = rows.reduce((s, m) => s + (Number(m.calls) || 0), 0);
    // The pricing service may still estimate such calls from a same-provider model, so the
    // sentence states what the ledger carries, not an assumed zero.
    return unknownModelNote(calls, fMoney(rows.reduce((s, m) => s + costOf(m), 0), currency), t, fInt);
}

interface AttentionInput {
    adoption: OverviewAdoption | null;
    models: ModelRow[];
    isCustomerView: boolean;
    currency: string;
    t: T;
}

export function attentionRows({ adoption, models, isCustomerView, currency, t }: AttentionInput): AttentionRow[] {
    return [
        ...dormantRow(adoption, t),
        ...studioRows(adoption, t),
        ...(isCustomerView ? [] : unknownModelRow(models, currency, t)),
    ];
}
