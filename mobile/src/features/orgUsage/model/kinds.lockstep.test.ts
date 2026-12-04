/** Kind and usage-signal names follow agent-hub adoption/kindMeta.ts and StudioTable.tsx. */

import { webSourceText } from '@/shared/testing/webModule';

import { KIND_GROUP, KIND_KEYS, USAGE_LABELS, kindLabel, usageNoun } from './kinds';

const meta = webSourceText('pages/settings/usage/adoption/kindMeta.ts');
const table = webSourceText('pages/settings/usage/adoption/StudioTable.tsx');
const t = (_key: string, fallback: string) => fallback;

describe('Studio kinds', () => {
    it('names each kind and usage noun with the web’s key and fallback', () => {
        for (const kind of KIND_KEYS) {
            expect(meta).toContain(`${kind}: { labelKey: 'adoption.kind_${kind}', label: '${kindLabel(kind, t)}' }`);
        }
        for (const label of USAGE_LABELS) {
            expect(meta).toContain(`${label}: { labelKey: 'adoption.usage_${label}', label: '${usageNoun(label, t)}' }`);
        }
        expect((meta.match(/labelKey: 'adoption\.kind_/g) ?? []).length).toBe(KIND_KEYS.length);
        expect((meta.match(/labelKey: 'adoption\.usage_/g) ?? []).length).toBe(USAGE_LABELS.length);
        expect(kindLabel('nope', t)).toBe('nope');
        expect(usageNoun('nope', t)).toBe('nope');
    });

    it('groups the kinds like the Studio table', () => {
        const block = /const KIND_GROUP[^=]*= Object\.freeze\(\{([\s\S]*?)\}\);/.exec(table)?.[1] ?? '';
        const web = Object.fromEntries([...block.matchAll(/(\w+): '(\w+)'/g)].map((m) => [m[1], m[2]]));
        expect(KIND_GROUP).toEqual(web);
    });
});
