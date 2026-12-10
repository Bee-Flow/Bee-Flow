// The scenario library of the Learning Center ("Examples" with "Try it"):
// validation of scenarios.json and the generated client module.
//
// Contract of the generated agent-hub/src/components/onboarding/generated/scenarios.js:
//   SCENARIOS: Array<{ id, role, surface, lessonId?, gate?: { permission?, feature? },
//                      try: { kind: 'chat' } | { kind: 'route', path } }>
//   SURFACE_LESSONS: Record<surface, string[]>   (2-3 lesson ids per surface)
// The copy lives in the dictionary, never in the module:
//   learn.scenario.<id>.title / .desc / .prompt
//
// Pure functions; generate.mjs does the file I/O.

export const SCENARIO_ROLES = ['everyday', 'builder', 'admin'];
export const SCENARIO_SURFACES = ['chat', 'documents', 'agents', 'automations', 'apps', 'meetings', 'knowledge', 'admin'];
export const SCENARIO_TRY_KINDS = ['chat', 'route'];
export const SCENARIO_TEXT_FIELDS = ['title', 'desc', 'prompt'];
const SCENARIO_FIELDS = new Set(['id', 'role', 'surface', 'lessonId', 'gate', 'try', ...SCENARIO_TEXT_FIELDS]);
const GATE_FIELDS = new Set(['permission', 'feature']);
// Lower-case letters and digits in parts joined by single hyphens, checked
// without a regular expression.
const isKebabId = (id) => id.split('-').every((part) => part.length > 0 && [...part].every((c) => (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')));
const MAX_ID = 48;
const MAX_TITLE = 60;

export const scenarioKey = (id, field) => `learn.scenario.${id}.${field}`;

const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const isNameList = (v) => isText(v) || (Array.isArray(v) && v.length > 0 && v.every(isText));

function gateProblems(where, gate) {
    if (gate === undefined) return [];
    if (!gate || typeof gate !== 'object' || Array.isArray(gate)) return [`${where}: gate must be an object`];
    const out = [];
    for (const [k, v] of Object.entries(gate)) {
        if (!GATE_FIELDS.has(k)) out.push(`${where}: gate.${k} is not a known field (permission, feature)`);
        else if (!isNameList(v)) out.push(`${where}: gate.${k} must be a name or a non-empty list of names`);
    }
    return out;
}

function tryProblems(where, t) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return [`${where}: try must be an object`];
    if (!SCENARIO_TRY_KINDS.includes(t.kind)) return [`${where}: try.kind must be one of ${SCENARIO_TRY_KINDS.join(', ')}`];
    const extra = Object.keys(t).filter((k) => k !== 'kind' && !(t.kind === 'route' && k === 'path'));
    const out = extra.map((k) => `${where}: try.${k} is not a field of kind ${t.kind}`);
    if (t.kind === 'route' && !(typeof t.path === 'string' && (t.path === '/app' || t.path.startsWith('/app/')))) {
        out.push(`${where}: try.path must be an app path starting with /app/`);
    }
    return out;
}

function scenarioProblems(s, i, lessonIds, seen) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return [`scenario #${i}: must be an object`];
    const where = `scenario ${typeof s.id === 'string' ? s.id : `#${i}`}`;
    const out = [];
    if (typeof s.id !== 'string' || s.id.length > MAX_ID || !isKebabId(s.id)) out.push(`${where}: id must be lower-case kebab-case (a-z, 0-9, single hyphens) and be at most ${MAX_ID} characters`);
    else if (seen.has(s.id)) out.push(`${where}: id is used twice`);
    else seen.add(s.id);
    for (const k of Object.keys(s)) if (!SCENARIO_FIELDS.has(k)) out.push(`${where}: ${k} is not a known field`);
    if (!SCENARIO_ROLES.includes(s.role)) out.push(`${where}: role must be one of ${SCENARIO_ROLES.join(', ')}`);
    if (!SCENARIO_SURFACES.includes(s.surface)) out.push(`${where}: surface must be one of ${SCENARIO_SURFACES.join(', ')}`);
    if (s.lessonId !== undefined && !lessonIds.has(s.lessonId)) out.push(`${where}: lessonId ${s.lessonId} is not in the curriculum`);
    out.push(...gateProblems(where, s.gate));
    out.push(...tryProblems(where, s.try));
    for (const f of SCENARIO_TEXT_FIELDS) if (!isText(s[f])) out.push(`${where}: ${f} must be a non-empty string`);
    if (isText(s.title) && s.title.length > MAX_TITLE) out.push(`${where}: title is longer than ${MAX_TITLE} characters`);
    return out;
}

function surfaceLessonProblems(map, lessonIds) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return ['surfaceLessons must be an object'];
    const out = [];
    for (const k of Object.keys(map)) if (!SCENARIO_SURFACES.includes(k)) out.push(`surfaceLessons.${k}: not a surface`);
    for (const surface of SCENARIO_SURFACES) {
        const ids = map[surface];
        if (!Array.isArray(ids) || ids.length < 2 || ids.length > 3) { out.push(`surfaceLessons.${surface}: needs 2-3 lesson ids`); continue; }
        if (new Set(ids).size !== ids.length) out.push(`surfaceLessons.${surface}: a lesson is listed twice`);
        for (const id of ids) if (!lessonIds.has(id)) out.push(`surfaceLessons.${surface}: lesson ${id} is not in the curriculum`);
    }
    return out;
}

/** Every problem in a parsed scenarios.json; `lessonIds` is the set of curriculum lesson ids. */
export function validateScenarios(doc, lessonIds) {
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.scenarios)) return ['scenarios.json: scenarios must be an array'];
    const seen = new Set();
    return [
        ...doc.scenarios.flatMap((s, i) => scenarioProblems(s, i, lessonIds, seen)),
        ...surfaceLessonProblems(doc.surfaceLessons, lessonIds),
    ];
}

/** The client entry of one scenario: exactly the contract's fields, optional ones only when set. */
function scenarioEntry(s) {
    const entry = { id: s.id, role: s.role, surface: s.surface };
    if (s.lessonId !== undefined) entry.lessonId = s.lessonId;
    if (s.gate && Object.keys(s.gate).length) entry.gate = s.gate;
    entry.try = s.try.kind === 'route' ? { kind: 'route', path: s.try.path } : { kind: 'chat' };
    return entry;
}

/**
 * Validates `doc`, files its copy with `put(key, english)` and returns the
 * module source after `header`. With problems, nothing is put and `source` is null.
 */
export function buildScenarios(doc, lessonIds, put, header) {
    const problems = validateScenarios(doc, lessonIds);
    if (problems.length) return { problems, source: null, count: 0 };
    for (const s of doc.scenarios) for (const f of SCENARIO_TEXT_FIELDS) put(scenarioKey(s.id, f), s[f]);
    const surfaceLessons = Object.fromEntries(SCENARIO_SURFACES.map((k) => [k, doc.surfaceLessons[k]]));
    // One line per entry: the library grows, and the file stays under the lint line cap.
    const rows = (entries) => entries.map((e) => `    ${e},`).join('\n');
    const source = `${header}export const SCENARIOS = [\n${rows(doc.scenarios.map((s) => JSON.stringify(scenarioEntry(s))))}\n];\n\nexport const SURFACE_LESSONS = {\n${rows(Object.entries(surfaceLessons).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`))}\n};\n`;
    return { problems: [], source, count: doc.scenarios.length };
}
