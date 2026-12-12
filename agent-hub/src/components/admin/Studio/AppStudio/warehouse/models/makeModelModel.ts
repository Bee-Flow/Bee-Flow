/**
 * "Make this a model" without React: the choices of the panel drafted from the plan the server found
 * (server: appStudio/warehouse/modelPlan.mts), the request a draft or an assistant's proposal sends,
 * and the short line that says what a thing is made of.
 */
import type { MakeModelInput, ModelPlan, PlanThing } from '@/api/studioWarehouseModelPlan';
import type { SplitRule } from '@/api/studioWarehouseSplit';
import type { ModelProposal } from '@/hooks/appBuilderStream/modelProposals';
import { unknownText } from './splitModel';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;
type Field = { key: string; name: string };

export interface ThingDraft {
    key: string;
    name: string;
    columns: string[];
    rule: SplitRule;
    order?: string;
    unknown: string;
    take: boolean;
}

export interface MakeModelDraft {
    things: ThingDraft[];
    /** Save what one row is (the grain the plan found) with the model. */
    grain: boolean;
}

/** Every thing the plan found, ticked; the Unknown row's text in the reader's language. */
export function draftOfPlan(plan: ModelPlan, t: T): MakeModelDraft {
    return {
        things: plan.things.map((x: PlanThing) => ({
            key: x.key, name: x.name, columns: x.columns, rule: x.rule, ...(x.order ? { order: x.order } : {}),
            unknown: unknownText(x.name, t), take: true,
        })),
        grain: !!plan.grain,
    };
}

/** The request of a draft: the ticked things; null when none is ticked or one has no name. */
export function inputOfDraft(d: MakeModelDraft, plan: ModelPlan, confirm = false): MakeModelInput | null {
    const taken = d.things.filter((x) => x.take);
    if (!taken.length || taken.some((x) => !x.name.trim())) return null;
    return {
        things: taken.map((x) => ({
            key: x.key, name: x.name.trim(), columns: x.columns, rule: x.rule,
            ...(x.rule !== 'common' && x.order ? { order: x.order } : {}), ...(x.unknown.trim() ? { unknown: x.unknown.trim() } : {}),
        })),
        ...(d.grain && plan.grain ? { grain: plan.grain.fields } : {}),
        ...(confirm ? { confirm: true } : {}),
    };
}

/** The request of an assistant's proposal: its things and grain as they are. */
export function inputOfProposal(p: ModelProposal, confirm = false): MakeModelInput {
    return {
        things: p.things.map((x) => ({ key: x.key, name: x.name, columns: x.columns, rule: x.rule, ...(x.order ? { order: x.order } : {}), ...(x.unknown ? { unknown: x.unknown } : {}) })),
        ...(p.grain?.length ? { grain: p.grain } : {}),
        ...(confirm ? { confirm: true } : {}),
    };
}

/** A column's name as the table shows it. */
export function fieldName(fields: readonly Field[], key: string): string {
    return fields.find((f) => f.key === key)?.name || key;
}

/** "Customer by Customer no.: Customer name, Region" */
export function thingLine(x: { name: string; key: string; columns: string[] }, fields: readonly Field[], t: T): string {
    const columns = x.columns.map((c) => fieldName(fields, c)).join(', ');
    return columns
        ? t('studio_model.thing_line', '{name} by {key}: {columns}', { name: x.name, key: fieldName(fields, x.key), columns })
        : t('studio_model.thing_line_bare', '{name} by {key}', { name: x.name, key: fieldName(fields, x.key) });
}
