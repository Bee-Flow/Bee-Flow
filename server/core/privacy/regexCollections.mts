import { compileUserPattern } from '../text/userPattern.js';

/** Resolve only the rules selected for this policy. The global library is inert by itself. */
type Rule = { id: string; name?: string; pattern?: string };
type Collection = { id: string; name?: string; ruleIds?: string[] };
type Library = { rules?: Rule[]; collections?: Collection[] };
type Warning = {
    collectionId: string;
    reason: 'collection_not_found' | 'rule_not_found' | 'rule_invalid' | 'collection_empty';
    ruleId?: string;
};

function byId<T extends { id: string }>(items: T[] | undefined): Map<string, T> {
    return new Map((Array.isArray(items) ? items : []).filter(item => item?.id).map(item => [item.id, item]));
}

export function resolveRegexCollections(collectionIds: string[] | undefined, library?: Library | null) {
    const rulesWithNames: { name: string; pattern: string }[] = [];
    const stalenessWarnings: Warning[] = [];
    if (!Array.isArray(collectionIds) || !collectionIds.length) return { rulesWithNames, stalenessWarnings };

    const rules = byId(library?.rules);
    const collections = byId(library?.collections);
    const included = new Set<string>();
    for (const collectionId of collectionIds) {
        const collection = collections.get(collectionId);
        if (!collection) {
            stalenessWarnings.push({ collectionId, reason: 'collection_not_found' });
            continue;
        }
        let hasRule = false;
        for (const ruleId of Array.isArray(collection.ruleIds) ? collection.ruleIds : []) {
            const rule = rules.get(ruleId);
            if (!rule?.pattern) {
                stalenessWarnings.push({ collectionId, ruleId, reason: 'rule_not_found' });
                continue;
            }
            // Legacy rows can predate save-time validation. Use the same
            // bounded compiler cache as the runtime and exclude inert rules.
            if (!compileUserPattern(rule.pattern).ok) {
                stalenessWarnings.push({ collectionId, ruleId, reason: 'rule_invalid' });
                continue;
            }
            hasRule = true;
            if (included.has(ruleId)) continue;
            included.add(ruleId);
            rulesWithNames.push({ name: rule.name || rule.id, pattern: rule.pattern });
        }
        if (!hasRule) stalenessWarnings.push({ collectionId, reason: 'collection_empty' });
    }
    return { rulesWithNames, stalenessWarnings };
}
