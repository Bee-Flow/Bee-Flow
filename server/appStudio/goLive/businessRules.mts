/** A live change to enforcement needs the usual explicit acknowledgement.
 * Keep fixtures and field values out of the contract, logs and change cards. */
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { settingsOf } from '../../stores/lib/businessRules/schema.mts';
import type { ContractInput, ContractLine } from './accessContract.mts';
import { englishOf, msg } from './say.mts';

type Brief = Record<string, { name: string; signature: string }>;

function active(model: unknown): Brief {
    const rules = settingsOf(model)?.active;
    if (!Array.isArray(rules)) return {};
    return Object.fromEntries(rules.map(({ examples: _tests, ...rule }) =>
        [rule.id, { name: rule.name, signature: hashDefinition(rule) }]));
}

function changes(before: Brief, after: Brief) {
    const lines: ContractLine[] = [];
    for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
        const old = before[id], next = after[id];
        if (old?.signature === next?.signature) continue;
        const change = !old ? 'added' : next ? 'changed' : 'removed';
        const code = 'business_rule_' + change;
        const words = msg('studio_rule_governance.' + change, { rule: (next ?? old).name });
        lines.push({
            key: [code, id, next?.signature ?? old.signature].join(':'), code, subject: id, role: null,
            direction: old ? 'weaker' : 'lost', text: englishOf(words), msg: words,
        });
    }
    return lines;
}

export const ruleContract: ContractInput = {
    name: 'businessRules',
    build: (_def, model) => active(model),
    compare: (before, after) => changes((before ?? {}) as Brief, (after ?? {}) as Brief),
};
