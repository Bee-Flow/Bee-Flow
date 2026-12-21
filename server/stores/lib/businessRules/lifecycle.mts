/** Draft edits use the data model's compare-and-set. Only the owner can explicitly
 * activate the exact saved revision. A design restore cannot replace an active rule. */
import { isDeepStrictEqual } from 'node:util';
import { compilePolicy, type Policy } from './policy.mts';
import { ruleTests } from './evaluate.mts';
import { settingsOf, type Model, type Rule, type RuleSettings } from './schema.mts';

type Save = {
    ownerId: string; actorId?: string; activate?: boolean; twin?: boolean; currentVersion: number; expectedVersion?: number | null;
};

function published(rules: RuleSettings | undefined) {
    if (!rules) return { active: [] };
    const { draft: _draft, ...active } = rules;
    return active;
}

function exercisesAllowedPath(rule: Rule) {
    if (rule.kind !== 'transition' && rule.kind !== 'approval') {
        return rule.examples?.some(e => e.expected && e.rows[rule.tableId]?.length);
    }
    const field = rule.kind === 'approval' ? rule.status : rule.field;
    const target = rule.kind === 'approval' ? rule.approved : rule.to;
    const from = rule.kind === 'approval' ? rule.pending : rule.from;
    return rule.examples?.some(e => e.expected && e.rows[rule.tableId]?.some(row =>
        row[field] === target && e.before?.[rule.tableId]?.some(old => old.id === row.id && old[field] === from)));
}

function exampleError(model: Model, rules: NonNullable<RuleSettings['draft']>) {
    const results = ruleTests(compilePolicy(model, rules), rules);
    for (const rule of rules) {
        const tests = results.filter(r => r.ruleId === rule.id);
        if (!exercisesAllowedPath(rule) || !tests.some(t => !t.expected)) {
            return 'Save an allowed and a refused example for ' + rule.name + ' before activating.';
        }
        if (tests.some(t => t.expected !== t.allowed)) return 'Check the failing examples for ' + rule.name + ' before activating.';
    }
}

export function prepareRuleSave(previous: unknown, model: unknown, save: Save):
    { error: string } | { settings?: RuleSettings } {
    // Only the internal test copy has a synthetic owner and this saver. It
    // receives a copy of the active policy, never a request to activate one.
    if (save.twin && save.ownerId.startsWith('twin:') && !save.activate) return {};
    const current = settingsOf(previous), candidate = settingsOf(model);
    if (!isDeepStrictEqual(published(current), published(candidate))) {
        return { error: 'Change the draft in Business rules. Active rules can only change through activation.' };
    }
    const changed = !isDeepStrictEqual(current?.draft, candidate?.draft);
    if (changed && save.actorId && save.actorId !== save.ownerId) return { error: 'Only the app owner may save rule drafts.' };
    if ((changed || save.activate) && save.expectedVersion !== save.currentVersion) {
        return { error: 'Reload the data model before saving these business rules.' };
    }
    if (!save.activate) return {};
    return activateRuleSet(previous, model, save);
}

function activateRuleSet(previous: unknown, model: unknown, save: Save): { error: string } | { settings: RuleSettings } {
    const current = settingsOf(previous);
    if (!save.actorId || save.actorId !== save.ownerId) return { error: 'Only the app owner may activate business rules.' };
    if (!current?.draft || !isDeepStrictEqual(previous, model)) {
        return { error: 'Save the draft, reload the data model and activate the saved revision.' };
    }
    const error = exampleError(model as Model, current.draft);
    if (error) return { error };
    return { settings: { active: current.draft, activeVersion: save.currentVersion + 1,
        activatedBy: save.actorId, activatedAt: new Date().toISOString() } };
}

/** A policy contains only column projections, declared rules and the active revision.
 * Updating the model also refreshes table names in the same migration. */
export function migrationPolicy(previous: unknown, model: unknown): Policy | undefined {
    const next = settingsOf(model);
    if (!next?.activeVersion && !next?.active.length && !settingsOf(previous)?.active.length) return undefined;
    return compilePolicy(model as Model, next?.active ?? [], next?.activeVersion ?? 0);
}

export function previewPolicy(model: Model) {
    const set = model.businessRules;
    const rules = set?.draft ?? set?.active ?? [];
    const policy = compilePolicy(model, rules, set?.activeVersion);
    return { policy, tests: ruleTests(policy, rules) };
}
