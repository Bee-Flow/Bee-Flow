// Run: node --test .claude/handoff/curriculum/scenarioLib.test.mjs
//
// Validation of scenarios.json and the shape of the generated module, plus a
// check that the real scenarios.json passes against the real curriculum.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCENARIO_SURFACES, buildScenarios, scenarioKey, validateScenarios } from './scenarioLib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LESSONS = new Set(['chat-first-answer', 'prompt-basics', 'knowledge-bases']);
const surfaceLessons = () => Object.fromEntries(SCENARIO_SURFACES.map((s) => [s, ['chat-first-answer', 'prompt-basics']]));
const scenario = (over = {}) => ({
    id: 'mail-to-actions', role: 'everyday', surface: 'chat', lessonId: 'prompt-basics', gate: {},
    try: { kind: 'chat' }, title: 'Turn a mail thread into actions', desc: 'A checklist.', prompt: 'List the actions.', ...over,
});
const doc = (...scenarios) => ({ scenarios, surfaceLessons: surfaceLessons() });

test('a valid library has no problems', () => {
    assert.deepEqual(validateScenarios(doc(scenario(), scenario({ id: 'kb', surface: 'knowledge', try: { kind: 'route', path: '/app/studio/knowledge' }, gate: { permission: ['manage_knowledge'] } })), LESSONS), []);
});

test('each broken field is named', () => {
    const cases = [
        [scenario({ id: 'Not Kebab' }), /id must be lower-case kebab-case/],
        [scenario({ role: 'boss' }), /role must be one of/],
        [scenario({ surface: 'projects' }), /surface must be one of/],
        [scenario({ lessonId: 'no-such-lesson' }), /lessonId no-such-lesson is not in the curriculum/],
        [scenario({ try: { kind: 'open' } }), /try\.kind must be one of/],
        [scenario({ try: { kind: 'route' } }), /try\.path must be an app path/],
        [scenario({ try: { kind: 'route', path: 'https://example.org' } }), /try\.path must be an app path/],
        [scenario({ try: { kind: 'chat', path: '/app' } }), /try\.path is not a field of kind chat/],
        [scenario({ gate: { permissionsAll: ['x'] } }), /gate\.permissionsAll is not a known field/],
        [scenario({ gate: { feature: [] } }), /gate\.feature must be a name/],
        [scenario({ title: 'x'.repeat(61) }), /title is longer than 60/],
        [scenario({ prompt: '  ' }), /prompt must be a non-empty string/],
        [scenario({ extra: 1 }), /extra is not a known field/],
    ];
    for (const [s, rx] of cases) {
        const problems = validateScenarios(doc(s), LESSONS);
        assert.ok(problems.some((p) => rx.test(p)), `${rx} → ${problems.join('; ')}`);
    }
});

test('duplicate ids and a bad surface map are problems', () => {
    assert.match(validateScenarios(doc(scenario(), scenario()), LESSONS).join(), /id is used twice/);
    const short = { scenarios: [scenario()], surfaceLessons: { ...surfaceLessons(), chat: ['prompt-basics'] } };
    assert.match(validateScenarios(short, LESSONS).join(), /surfaceLessons\.chat: needs 2-3 lesson ids/);
    const missing = surfaceLessons(); delete missing.admin;
    assert.match(validateScenarios({ scenarios: [], surfaceLessons: missing }, LESSONS).join(), /surfaceLessons\.admin: needs 2-3/);
    const unknown = { scenarios: [], surfaceLessons: { ...surfaceLessons(), apps: ['chat-first-answer', 'gone'], projects: ['a', 'b'] } };
    const p = validateScenarios(unknown, LESSONS).join();
    assert.match(p, /lesson gone is not in the curriculum/);
    assert.match(p, /surfaceLessons\.projects: not a surface/);
    assert.deepEqual(validateScenarios({}, LESSONS), ['scenarios.json: scenarios must be an array']);
});

test('buildScenarios writes only the contract fields and puts the copy in the dictionary', async () => {
    const dict = new Map();
    const put = (k, v) => dict.set(k, v);
    const route = scenario({ id: 'kb', lessonId: undefined, gate: { feature: 'automations' }, try: { kind: 'route', path: '/app/studio/forms' } });
    const r = buildScenarios(doc(scenario(), route), LESSONS, put, '// header\n');
    assert.deepEqual(r.problems, []);
    assert.equal(r.count, 2);
    const url = `data:text/javascript,${encodeURIComponent(r.source)}`;
    const mod = await import(url);
    assert.deepEqual(mod.SCENARIOS, [
        { id: 'mail-to-actions', role: 'everyday', surface: 'chat', lessonId: 'prompt-basics', try: { kind: 'chat' } },
        { id: 'kb', role: 'everyday', surface: 'chat', gate: { feature: 'automations' }, try: { kind: 'route', path: '/app/studio/forms' } },
    ]);
    assert.deepEqual(Object.keys(mod.SURFACE_LESSONS), SCENARIO_SURFACES);
    assert.equal(dict.get(scenarioKey('kb', 'title')), route.title);
    assert.equal(dict.get('learn.scenario.mail-to-actions.prompt'), 'List the actions.');
    assert.equal(dict.size, 6);

    const bad = new Map();
    const failed = buildScenarios(doc(scenario({ role: 'x' })), LESSONS, (k, v) => bad.set(k, v), '');
    assert.equal(failed.source, null);
    assert.equal(bad.size, 0, 'nothing is filed for an invalid library');
});

test('the authored scenarios.json is valid against curriculum.json', () => {
    const curriculum = JSON.parse(fs.readFileSync(path.join(HERE, 'curriculum.json'), 'utf8'));
    const ids = new Set(curriculum.courses.flatMap((c) => c.lessons.map((l) => l.id)));
    const authored = JSON.parse(fs.readFileSync(path.join(HERE, 'scenarios.json'), 'utf8'));
    assert.deepEqual(validateScenarios(authored, ids), []);
    const nl = JSON.parse(fs.readFileSync(path.join(HERE, 'scenarios.nl.json'), 'utf8'));
    const expected = authored.scenarios.flatMap((s) => ['title', 'desc', 'prompt'].map((f) => scenarioKey(s.id, f))).sort();
    assert.deepEqual(Object.keys(nl).sort(), expected, 'scenarios.nl.json covers exactly the generated keys');
});
