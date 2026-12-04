/**
 * What the Adoption report calls an AREA of the product (server/shared/
 * usageAreas.js): its order, its name, and its chart slot. The eight areas
 * that carry the most spend take the eight chart colours in that order; every
 * other area is drawn, together with "other", in the neutral ink. Ported from
 * agent-hub components/shared/usageAreaMeta.ts and adoption/AreasSection.tsx
 * (`foldAreas`); `areas.lockstep.test.ts` pins both.
 */

import type { TranslateFn } from '@/core/i18n';

import type { AdoptionArea, AdoptionAreaSource } from './adoptionTypes';

interface AreaEntry {
    labelKey: string;
    labelFallback: string;
    series: boolean;
}

const AREA_TABLE: Readonly<Record<string, AreaEntry>> = {
    agents: { labelKey: 'adoption.area_agents', labelFallback: 'Agents', series: true },
    chat: { labelKey: 'adoption.area_chat', labelFallback: 'Direct chat', series: true },
    automations: { labelKey: 'adoption.area_automations', labelFallback: 'Automations', series: true },
    forms: { labelKey: 'adoption.area_forms', labelFallback: 'Forms', series: true },
    apps: { labelKey: 'adoption.area_apps', labelFallback: 'Apps', series: true },
    cowork: { labelKey: 'adoption.area_cowork', labelFallback: 'Cowork', series: true },
    meetings: { labelKey: 'adoption.area_meetings', labelFallback: 'Meeting notes', series: true },
    knowledge: { labelKey: 'adoption.area_knowledge', labelFallback: 'Knowledge', series: false },
    documents: { labelKey: 'adoption.area_documents', labelFallback: 'Documents', series: false },
    projects: { labelKey: 'adoption.area_projects', labelFallback: 'Projects', series: true },
    webpages: { labelKey: 'adoption.area_webpages', labelFallback: 'Webpages', series: false },
    skills: { labelKey: 'adoption.area_skills', labelFallback: 'Skills', series: false },
    datatables: { labelKey: 'adoption.area_datatables', labelFallback: 'Datatables', series: false },
    media: { labelKey: 'adoption.area_media', labelFallback: 'Media', series: false },
    system: { labelKey: 'adoption.area_system', labelFallback: 'Product features', series: false },
    other: { labelKey: 'adoption.area_other', labelFallback: 'Other', series: false },
};

export const OTHER_AREA = 'other';

/** The area ids in report order. */
export const AREA_ORDER: readonly string[] = Object.keys(AREA_TABLE);

/** The ids that get their own series (and chart slot); the rest fold into "other". */
export const SERIES_AREAS: readonly string[] = AREA_ORDER.filter((id) => AREA_TABLE[id]?.series === true);

export function areaLabel(id: string | null | undefined, t: TranslateFn): string {
    const entry = id ? AREA_TABLE[id] : undefined;
    const known = entry ?? AREA_TABLE[OTHER_AREA];
    return known ? t(known.labelKey, known.labelFallback) : '';
}

/** The `--chart-N` slot (0-based) of an area, or null: drawn as part of the neutral "Other". */
export function areaSlot(id: string): number | null {
    const slot = SERIES_AREAS.indexOf(id);
    return slot < 0 ? null : slot;
}

/** The series an area is drawn in: itself when it has a slot, else "other". */
export function seriesAreaOf(id: string): string {
    return SERIES_AREAS.includes(id) ? id : OTHER_AREA;
}

/** One row of the area list: a series area, or "Other" with the areas folded into it. */
export interface AreaRow {
    id: string;
    cost: number;
    calls: number | null;
    /** For "Other" the largest of its areas: people cannot be summed across areas. */
    people: number;
    folded: string[];
    sources: AdoptionAreaSource[];
}

/**
 * The areas as the report draws them: every series area with spend, then
 * "Other" holding every area without a slot, so list, chart and total agree.
 */
export function foldAreas(areas: readonly AdoptionArea[]): AreaRow[] {
    const rows = new Map<string, AreaRow>();
    const ordered = [...areas].sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area));
    for (const a of ordered) {
        const id = seriesAreaOf(a.area);
        const row = rows.get(id) ?? { id, cost: 0, calls: null, people: 0, folded: [], sources: [] };
        row.cost += Number(a.cost) || 0;
        if (a.calls != null) row.calls = (row.calls ?? 0) + Number(a.calls);
        row.people = Math.max(row.people, Number(a.people) || 0);
        if (id !== a.area && (Number(a.cost) > 0 || (a.calls ?? 0) > 0)) row.folded.push(a.area);
        row.sources.push(...a.sources);
        rows.set(id, row);
    }
    const list = [...rows.values()].filter((r) => r.cost > 0 || (r.calls ?? 0) > 0);
    const other = list.filter((r) => r.id === 'other');
    return [...list.filter((r) => r.id !== 'other').sort((a, b) => b.cost - a.cost), ...other];
}

/** The subtitle of an area row: the areas folded into "Other", else people and calls. */
export function areaRowSub(row: AreaRow, showCalls: boolean, t: TranslateFn, count: (n: number) => string): string {
    if (row.id === 'other' && row.folded.length) return row.folded.map((id) => areaLabel(id, t)).join(', ');
    const parts = [t('adoption.areas_people', '{n} people', { n: count(row.people) })];
    if (showCalls && row.calls != null) parts.push(t('adoption.areas_calls', '{n} calls', { n: count(row.calls) }));
    return parts.join(' · ');
}
