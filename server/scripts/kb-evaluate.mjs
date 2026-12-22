// @typecheck strict
// Offline quality gate. Consume reviewed labels, never raw queries, answers,
// prompts or credentials. Print aggregates only, also on validation failure.
import { readFileSync } from 'node:fs';
import { z } from '../utils/zod.js';

const label = z.object({
    language: z.string().regex(/^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$/),
    relevant: z.array(z.string().min(1)),
    retrieved: z.array(z.string().min(1)),
    correct: z.boolean(),
    refused: z.boolean(),
    supportedClaims: z.number().int().nonnegative(),
    claims: z.number().int().nonnegative(),
    unauthorized: z.boolean(),
    retrievalMs: z.number().nonnegative(),
    firstTextMs: z.number().nonnegative(),
    totalMs: z.number().nonnegative(),
}).strict().refine(r => r.supportedClaims <= r.claims && r.totalMs >= r.firstTextMs &&
    r.totalMs >= r.retrievalMs && (!r.correct || !r.relevant.length || (!r.refused && r.claims > 0)));

/** @typedef {import('zod').infer<typeof label>} Row */
/** @param {number[]} samples */
function p95(samples) {
    return samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
}
/** @param {number} n @param {number} total */
function ratio(n, total) { return total ? n / total : null; }

/** @param {Row[]} rows */
function summary(rows) {
    const answerable = rows.filter(r => r.relevant.length);
    const unknown = rows.filter(r => !r.relevant.length);
    let recall = 0, ndcg = 0;
    for (const row of answerable) {
        const wanted = new Set(row.relevant);
        const first = row.retrieved.slice(0, 10);
        let found = 0, dcg = 0, ideal = 0;
        for (let i = 0; i < Math.min(10, wanted.size); i++) ideal += 1 / Math.log2(i + 2);
        for (const [rank, id] of first.entries()) {
            if (wanted.delete(id)) { found++; dcg += 1 / Math.log2(rank + 2); }
        }
        recall += found / (found + wanted.size);
        ndcg += dcg / ideal;
    }
    const claims = rows.reduce((n, r) => n + r.claims, 0);
    return {
        cases: rows.length, recall10: ratio(recall, answerable.length), ndcg10: ratio(ndcg, answerable.length),
        accuracy: ratio(answerable.filter(r => r.correct).length, answerable.length),
        grounded: ratio(rows.reduce((n, r) => n + r.supportedClaims, 0), claims),
        abstention: ratio(unknown.filter(r => r.refused && r.correct).length, unknown.length),
        unauthorized: rows.filter(r => r.unauthorized).length,
        p95Ms: { retrieval: p95(rows.map(r => r.retrievalMs)), firstText: p95(rows.map(r => r.firstTextMs)), total: p95(rows.map(r => r.totalMs)) },
    };
}

const input = readFileSync(0, 'utf8').trim().split(/\r?\n/);
const rows = input.map((line, index) => {
    try { return label.parse(JSON.parse(line)); }
    catch { throw Error('Invalid quality record on line ' + (index + 1)); }
});
const overall = summary(rows);
const languages = [...new Set(rows.map(r => r.language))];
const byLanguage = Object.fromEntries(languages.map(lang => [lang, summary(rows.filter(r => r.language === lang))]));
console.log(JSON.stringify({ overall, byLanguage }, null, 2));
if (overall.unauthorized || (overall.recall10 ?? 0) < 0.95 || (overall.accuracy ?? 0) < 0.95 ||
    (overall.grounded ?? 0) < 0.98 || (overall.abstention ?? 0) < 0.95) process.exitCode = 1;
