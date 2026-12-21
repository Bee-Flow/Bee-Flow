/** The assistant edits one draft rule at a time through the ordinary CAS
 * save. It can evaluate fictional examples, never activate or inspect rows. */
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { type Model, type Rule, type RuleSettings, ruleSchema } from '../../stores/lib/businessRules/schema.mts';
import { businessRuleErrors } from '../../stores/lib/businessRules/validate.mts';
import { previewPolicy } from '../../stores/lib/businessRules/lifecycle.mts';

type Draft = { dataModel?: Model; dataModelVersion?: number; partSaves?: unknown };
type Refused = { error: string; errors?: string[]; _fixHint?: string };
type Rebase = (latest: Model) => Model | Refused;
type Persist = (wrap: Draft, model: Model, rebase: Rebase) => Promise<{ version?: number; rebased?: boolean } | Refused>;
const nodeRequire = createRequire(import.meta.url);
const input = z.union([
    z.strictObject({ rule: ruleSchema }),
    z.strictObject({ removeId: z.string().regex(/^rule_[a-zA-Z0-9_-]{1,60}$/) }),
]);
const lookup = z.strictObject({ ruleId: z.string().optional(), active: z.boolean().optional() });
const ownerOnly = { error: 'Only the app owner may manage business rules.' };
const nextStep = 'The app owner checks the impact and activates the saved draft under Data > Business rules. The draft has no effect on writes.';

const save: Persist = async (wrap, model, rebase) => {
    const shared = nodeRequire('./dataToolsShared') as {
        persistDataModel(wrap: Draft, model: Model, options: { rebase: Rebase }): Promise<{ version?: number; rebased?: boolean }>;
        dataModelPersistError(result: unknown): Refused | null;
    };
    const result = await shared.persistDataModel(wrap, model, { rebase });
    return shared.dataModelPersistError(result) ?? result;
};

function report(model: Model, id?: string) {
    const rules = model.businessRules;
    const source = rules?.draft ?? rules?.active ?? [];
    const { tests } = previewPolicy(model);
    return {
        version: rules?.activeVersion ?? 0, draft: !!rules?.draft,
        rules: source.filter(r => !id || r.id === id).map(({ examples, ...rule }) => ({
            ...rule, ...(id ? { examples } : { examples: examples?.length ?? 0 }),
        })),
        tests: tests.filter(r => !id || r.ruleId === id),
        ...(rules?.draft ? { nextStep } : {}),
    };
}

export function inspectBusinessRules(wrap: Draft, args: unknown) {
    if (wrap.partSaves) return ownerOnly;
    const parsed = lookup.safeParse(args);
    if (!parsed.success) return { error: 'Use only ruleId and active to select a rule or version.' };
    const model = wrap.dataModel ?? { tables: [] };
    const rules = model.businessRules;
    return report(parsed.data.active && rules ? { ...model, businessRules: { ...rules, draft: undefined } } : model,
        parsed.data.ruleId);
}

const candidates = (s?: RuleSettings) => s?.draft ?? s?.active ?? [];
const find = (model: Model, id: string) => candidates(model.businessRules).find(r => r.id === id);

function editRule(model: Model, id: string, value: Rule | null): Model | Refused {
    const draft = [...candidates(model.businessRules)];
    const index = draft.findIndex(r => r.id === id);
    if (value) draft[index === -1 ? draft.length : index] = value;
    else if (index >= 0) draft.splice(index, 1);
    else return { error: 'Unknown rule. Read app_list_business_rules before removing one.' };
    const next = { ...model, modelVersion: Math.max(model.modelVersion ?? 1, 3), businessRules: { active: [], ...model.businessRules, draft } };
    const errors = businessRuleErrors(next);
    if (errors.length) return { error: 'Review the proposed business rule.', errors };
    return next;
}

export async function draftBusinessRule(wrap: Draft, args: unknown, persist: Persist = save) {
    if (wrap.partSaves) return ownerOnly;
    const parsed = input.safeParse(args);
    if (!parsed.success) return {
        error: 'Send one complete rule or a removeId. Activating rules is an owner action in Studio.',
        _fixHint: 'Use the actual table ids, field keys and role keys in app_get_data_model.',
    };
    const { data } = parsed;
    const id = 'rule' in data ? data.rule.id : data.removeId;
    const rule = 'rule' in data ? data.rule : null;
    const base = wrap.dataModel ?? { tables: [] };
    const next = editRule(base, id, rule);
    if ('error' in next) return next;
    const rebase: Rebase = latest => {
        if (latest.businessRules?.activeVersion !== base.businessRules?.activeVersion ||
            !isDeepStrictEqual(find(base, id), find(latest, id))) {
            return { error: 'The active revision or this rule changed. Read app_list_business_rules again.' };
        }
        return editRule(latest, id, rule);
    };
    const saved = await persist(wrap, next, rebase);
    if ('error' in saved) return saved;
    const results = report(next, id);
    return { saved: 'draft', modelVersion: saved.version, id, tests: results.tests,
        readyForReview: !rule || (results.tests.every(t => t.allowed === t.expected)
            && results.tests.some(t => t.allowed) && results.tests.some(t => !t.allowed)),
        nextStep,
    };
}
