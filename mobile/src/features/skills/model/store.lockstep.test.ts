/**
 * Differential test: the web's skillStoreModel.ts and this port, run on the
 * same fixtures, must give the same answers. When this fails the web side
 * changed: update the port, never loosen the test.
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import * as port from './store';

const WEB = path.resolve(__dirname, '../../../../../agent-hub/src/components/skills/store/skillStoreModel.ts');

function loadWeb(): Record<string, (...args: unknown[]) => unknown> {
    const plain = ts.transpileModule(fs.readFileSync(WEB, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const names = [...plain.matchAll(/^export (?:function|const) (\w+)/gm)].map((m) => m[1] as string);
    const body = plain.replace(/^import .*$/gm, '').replace(/^export /gm, '');
    return new Function(`${body}\nreturn { ${names.join(', ')} };`)() as Record<string, (...args: unknown[]) => unknown>;
}

const call = (name: string, ...args: unknown[]) => (web[name] as (...a: unknown[]) => unknown)(...args);

const web = loadWeb();

const SKILLS = [
    { id: 'a', name: 'Alpha', description: 'First', category: 'Sales' },
    { id: 'b', name: 'beta', description: 'Second', category: ' Sales ', dynamicActivation: true },
    { id: 'c', name: 'Gamma', description: '', category: null, automationId: 'x' },
    { id: 'd', name: 'Delta', category: 'Ops' },
];
const STATS = {
    a: { uses: 1, lastUsedByMeAt: '2026-01-01T00:00:00Z' },
    b: { uses: 9, lastUsedByMeAt: null },
    c: { uses: 9, lastUsedByMeAt: '2026-02-01T00:00:00Z' },
};
const FILTERS = [
    { tab: 'popular', stats: STATS },
    { tab: 'lastused', stats: STATS },
    { tab: 'favorites', favorites: ['d', 'a'] },
    { tab: 'all', query: ' SECOND ' },
    { tab: 'cat:Sales' },
    { tab: 'cat:Ops', query: 'delta' },
    { tab: 'all', stats: null },
];

describe('skill store model, lockstep with the web', () => {
    it.each(FILTERS.map((f, i) => [i, f] as const))('storeSkills filter %i', (_i, filter) => {
        expect(port.storeSkills(SKILLS, filter)).toEqual(call('storeSkills', SKILLS, filter));
    });
    it('categoryTab and isDynamic agree', () => {
        expect(port.categoryTab('Sales')).toBe(call('categoryTab', 'Sales'));
        for (const s of SKILLS) expect(port.isDynamic(s)).toBe(call('isDynamic', s));
    });
});
