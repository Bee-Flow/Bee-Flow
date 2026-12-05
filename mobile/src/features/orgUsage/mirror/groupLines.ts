// GENERATED from agent-hub/src/pages/settings/usage/adoption/groupLines.ts by scripts/gen-shared-mirror.mjs — do not edit
// The rows of the groups table: one per group, and the small groups folded into "Other groups".
// Pure and light, so the phone mirrors it.

import type { TranslateFn } from '@/core/i18n';
import type { AdoptionGroups } from '../model/adoptionTypes';

/** One rendered row: a group, or the folded "Other groups". */
export interface GroupLine {
    key: string;
    name: string;
    sub: string;
    members: number;
    aiActive: number | null;
    adoptionRate: number | null;
    makers: number | null;
    cost: number | null;
    topArea: string | null;
}

function sourceLabel(source: string, t: TranslateFn): string {
    if (source === 'entra') return t('adoption.groups_src_entra', 'Entra ID');
    if (source === 'nextcloud') return t('adoption.groups_src_nextcloud', 'Nextcloud');
    return t('adoption.groups_src_local', 'Bee Flow');
}

export function groupLines(data: AdoptionGroups, t: TranslateFn): GroupLine[] {
    const lines: GroupLine[] = (data.groups || []).map(g => ({
        key: g.id, name: g.name, sub: sourceLabel(g.source, t), members: g.members, aiActive: g.aiActive,
        adoptionRate: g.adoptionRate, makers: g.makers, cost: g.cost, topArea: g.topArea,
    }));
    if (data.folded) {
        const f = data.folded;
        lines.push({
            key: '__folded', name: t('adoption.groups_folded', 'Other groups ({n})', { n: f.count }),
            // A merged set that is itself under five people shows its size only.
            sub: f.aiActive == null
                ? t('adoption.groups_folded_withheld', 'fewer than 5 members in total · figures withheld')
                : t('adoption.groups_folded_sub', 'fewer than 5 members each'),
            members: f.members, aiActive: f.aiActive,
            adoptionRate: f.adoptionRate, makers: f.makers, cost: f.cost, topArea: f.topArea,
        });
    }
    return lines;
}
