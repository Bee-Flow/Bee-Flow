// A fake of the server routes the "Split a column" wizard calls, for its panel tests: the value
// counts (the data query), the try-out (rules run by a small stand-in for pattern and keyword
// rules, plain string work), the proposal (the test's own answer) and the dry run. Every request
// is recorded.
//
// The stand-in reads a pattern as "(\d+)<suffix>": the number written just before the suffix.
// A keyword pattern is a word the text contains (upper and lower case alike).
import { jsonResponse, stubRecordingFetch } from './recordingFetch';
import type { RecordedCall } from './recordingFetch';

type Row = Record<string, unknown>;
type Rule = { kind: string; from?: string; target?: string; patterns?: string[]; cases?: Array<{ value: unknown; patterns: string[] }>; when?: { field: string; op: string } };

const empty = (v: unknown) => v === null || v === undefined || v === '';
const DIGITS = '(\\d+)';

/** The number written just before the pattern's suffix, or null. */
function numberBefore(pattern: string, text: string): number | null {
    const suffix = pattern.replace(DIGITS, '').toLowerCase();
    const lower = text.toLowerCase();
    for (let at = lower.indexOf(suffix); at > 0; at = lower.indexOf(suffix, at + 1)) {
        let start = at;
        while (start > 0 && text[start - 1] >= '0' && text[start - 1] <= '9') start -= 1;
        if (start < at) return Number(text.slice(start, at));
    }
    return null;
}

/** The rules over one row, as the server would run pattern and keyword rules. */
export function runRules(rules: Rule[], row: Row): Row {
    const out: Row = {};
    for (const rule of rules) {
        const key = rule.target;
        if (!key || (rule.when?.op === 'isNull' && !empty(out[key]))) continue;
        const text = String(row[rule.from || ''] ?? '');
        if (rule.kind === 'regex') {
            const hit = (rule.patterns || []).filter(Boolean).map((p) => numberBefore(p, text)).find((n) => n !== null);
            out[key] = hit ?? out[key] ?? null;
        } else if (rule.kind === 'keywords') {
            const c = (rule.cases || []).find((k) => k.patterns.some((p) => p && text.toLowerCase().includes(p.toLowerCase())));
            out[key] = c ? c.value : (out[key] ?? null);
        }
    }
    return out;
}

export interface FakeServer {
    /** Stored values of the column and their counts (the data query's answer). */
    counts?: Array<[string, number]>;
    /** The proposals' answers in turn; a Response is answered as it is (a refusal). */
    proposals?: unknown[];
    dryRun?: Row;
    column?: string;
}

/** Stub fetch with the fake; the returned list fills as requests are made. */
export function stubSplitServer(fake: FakeServer): RecordedCall[] {
    const proposals = [...(fake.proposals || [])];
    const column = fake.column || 'description';
    return stubRecordingFetch((call) => {
        const body = (call.body || {}) as { rules?: Rule[]; rows?: Row[]; aggregate?: unknown; dryRun?: boolean };
        if (call.url.endsWith('/data/query')) return jsonResponse({ rows: (fake.counts || []).map(([v, n]) => ({ [column]: v, n })) });
        if (call.url.endsWith('/derive/propose')) {
            const next = proposals.shift();
            return next instanceof Response ? next : jsonResponse(next ?? { rules: [], fields: [], fill: {} });
        }
        if (call.url.endsWith('/derive/run')) return jsonResponse(fake.dryRun ?? { dryRun: true, rows: 0, total: 0, wouldChange: 0, sample: [], errors: 0 });
        if (call.url.endsWith('/derive/try')) {
            const rows = body.rows || [];
            const outputs = rows.map((r) => runRules(body.rules || [], r));
            const targets = [...new Set((body.rules || []).map((r) => r.target).filter((k): k is string => !!k))];
            const fill = Object.fromEntries(targets.map((k) => [k, rows.length ? outputs.filter((o) => !empty(o[k])).length / rows.length : 0]));
            return jsonResponse({ rows: rows.map((input, i) => ({ input, output: outputs[i], errors: [] })), fill });
        }
        return jsonResponse({ job: null, pending: { rulesChanged: false, stale: false } });
    });
}
