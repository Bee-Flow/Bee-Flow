/**
 * The verdict of the check before publication, from what the other modules found. Pure: no
 * database, no clock. ./gate.mts gathers the input for a publication or a data model save.
 *
 * Every finding is a line with what it needs:
 *   ack     an acknowledgement (one per line, by its key). Under `block` it counts only when a
 *           second person gave it (`secondAcks`); the AI acting for X counts as X.
 *   reason  a name that existed at the last publication is gone: it needs a reason.
 *   fix     nothing acknowledges it (a red, stale or missing build; under `block` a field the live
 *           version reads).
 *   wait    the round has no verdict yet: none ran for this version (not_run: publishing starts
 *           it), one runs now (running), or the last could not run (infra: publishing runs it
 *           again). Each says which, never a waiting sentence without a round that runs.
 *   info    shown, asks nothing (a stronger contract, a type change already covered).
 *
 * The static part holds under every policy: the access contract, dropped names and the build.
 * Tests count under `warn` and `block` only. A first publication (nothing was live before) folds
 * what the access contract opens into one summary line with one acknowledgement. Under `block`, a
 * publication's data model changes (the dataModel section of "What changes") are lines to
 * acknowledge too, one per part they name.
 *
 * Every line and the sentence carry their words as a key with values (`msg`, namespace
 * studio_golive, ./say.mts), naming parts by the names a person gave them (./names.mts); `text`
 * is the same sentence in English.
 */

import { createHash } from 'node:crypto';
import type { ContractLine } from './accessContract.mts';
import { needsAck } from './accessContract.mts';
import type { AppName, NameReason } from './removedNames.mts';
import { removedSaid, withoutReason } from './removedNames.mts';
import type { Policy } from './policy.mts';
import { actionValue, emptyBook, fieldValue, placeName, typeValue } from './names.mts';
import type { NameBook } from './names.mts';
import { msg, say } from './say.mts';
import type { Msg, MsgValue } from './say.mts';

export type Need = 'ack' | 'reason' | 'fix' | 'wait' | 'info';
export type GateLine = {
    key: string; code: string; need: Need; text: string; role?: string | null; subject?: string; msg?: Msg;
    /** The summary of a first publication: the codes of the lines it stands for, with their counts. */
    folds?: Record<string, number>;
};
export type Outcome = 'pass' | 'baseline' | 'needs_ack' | 'needs_second_person' | 'needs_reason' | 'blocked' | 'wait';
export type RoundVerdict = 'passed' | 'failed' | 'error' | 'infra' | 'not_run' | 'running';

export type LiveRead = {
    table: string; field: string; screens: string[]; actions: string[]; change: 'removed' | 'typeChanged' | 'ruleChanged';
    from?: string; to?: string; rule?: string; tableId?: string; fieldId?: string;
};

export type JudgeInput = {
    policy: Policy;
    /** An app that existed before this check shipped, at its first check: the baseline, nothing asked. */
    exempt: boolean;
    contract: ContractLine[];
    removed: AppName[];
    reasons: NameReason[];
    build?: BuildState;
    /** The round of this version: its verdict, and the names of the tests that failed in it. */
    round?: { verdict: RoundVerdict; failing?: string[]; noRenderer?: boolean } | null;
    removedTests?: Array<{ id: string; name: string; revision?: number }>;
    liveReads?: LiveRead[];
    acks?: string[];
    secondAcks?: string[];
    /** What waits for the verdict: a publication (default) or a data model save; the sentence says which. */
    action?: 'publish' | 'save';
    /** Advice that needs nothing (a read that scans a large table: ./scanWarning.mts); shown, never blocking. */
    advice?: GateLine[];
    /** The names of the parts, both versions (./names.mts). */
    names?: NameBook;
    /** A first publication: what goes live, for its one summary line (accessContract.firstPublicationValues). */
    firstPublication?: { who: Msg[]; screens: number; actions: number; tables: number } | null;
    /** The data model changes a publication takes live (impact section dataModel): acknowledged under `block`. */
    modelChanges?: Array<{ id: string; text: string; msg?: Msg }>;
    /** A public screen that reads a table visitors may not read (./publicReads.mts): never folded into a first publication's summary. */
    publicReads?: GateLine[];
};

export type Judgement = {
    outcome: Outcome; policy: Policy; sentence: string; sentenceMsg: Msg;
    lines: GateLine[]; missingAcks: string[]; missingReasons: AppName[]; counts: Record<string, number>;
};

const RED = new Set(['failed', 'error']);
const PENDING = new Set(['infra', 'not_run', 'running']);

/** A line by key: its English text and its message. */
function said(base: Omit<GateLine, 'text' | 'msg'>, key: string, values?: Record<string, MsgValue>): GateLine {
    const s = say(key, values);
    return { ...base, text: s.text, msg: s.msg };
}

function contractLines(lines: ContractLine[]): GateLine[] {
    return lines.map((l) => ({ key: l.key, code: l.code, need: needsAck(l) ? 'ack' : 'info', text: l.text, role: l.role, subject: l.subject, ...(l.msg ? { msg: l.msg } : {}) }));
}

/**
 * A first publication: what the contract opens is one summary line with one acknowledgement; what
 * narrows stays as it is. Its key carries a hash of the lines it folds, so an acknowledgement
 * counts only for what was shown: a draft that opens more since then asks again.
 */
function firstPublicationLines(lines: GateLine[], first: NonNullable<JudgeInput['firstPublication']>): GateLine[] {
    const opened = lines.filter((l) => l.need === 'ack');
    if (!opened.length) return lines;
    const digest = createHash('sha256').update(opened.map((l) => l.key).sort().join('\n')).digest('hex').slice(0, 16);
    const summary = said({ key: `first_publication:${digest}`, code: 'first_publication', need: 'ack' }, 'studio_golive.first_publication', {
        who: first.who.length ? first.who : [msg('studio_golive.role_owner_only')], screens: first.screens, actions: first.actions, tables: first.tables,
    });
    return [{ ...summary, folds: countCodes(opened) }, ...lines.filter((l) => l.need !== 'ack')];
}

function nameLines(removed: AppName[], reasons: NameReason[], book: NameBook): GateLine[] {
    const missing = new Set(withoutReason(removed, reasons).map((n) => `${n.kind}:${n.name}`));
    return removed.map((n) => {
        const s = removedSaid(n, book);
        return {
            key: `name_removed:${n.kind}:${n.name}`, code: 'name_removed', subject: `${n.kind}:${n.name}`,
            need: missing.has(`${n.kind}:${n.name}`) ? 'reason' : 'info', text: s.text, msg: s.msg,
        };
    });
}

/** The code build of the draft: current and green, red, older than its inputs, or not there; null without code. */
export type BuildState = 'green' | 'red' | 'stale' | 'missing' | 'disabled' | null;

function buildLines(build: JudgeInput['build']): GateLine[] {
    if (build === 'disabled') return [said({ key: 'build_disabled', code: 'build_disabled', need: 'fix' }, 'studio_release.code_disabled')];
    if (build !== 'red' && build !== 'stale' && build !== 'missing') return [];
    return [said({ key: `build_${build}`, code: `build_${build}`, need: 'fix' }, `studio_golive.build_${build}`)];
}

/** The screens and actions of the live version that read a field, by name. */
export function whereOf(r: LiveRead, book: NameBook): MsgValue {
    const names = [
        ...r.screens.map((id) => placeName('screen', id, book) ?? null),
        ...r.actions.map((id) => placeName('action', id, book) ?? actionValue(id, book)),
    ].filter((x): x is string | Msg => x !== null);
    return names.length ? names : msg('studio_golive.where_live');
}

function liveLines(reads: LiveRead[], policy: Policy, book: NameBook): GateLine[] {
    return reads.map((r) => {
        const subject = `${r.table}.${r.field}`;
        const code = r.change === 'removed' ? 'live_reads_field' : (r.change === 'typeChanged' ? 'live_field_type' : 'live_field_rule');
        // Under block a field the live version reads is not removed or changed in place: the change route does it.
        const need: Need = policy === 'block' ? 'fix' : 'ack';
        const values: Record<string, MsgValue> = { field: fieldValue(r.table, r.field, book), where: whereOf(r, book) };
        if (r.change === 'typeChanged') Object.assign(values, { from: typeValue(r.from ?? ''), to: typeValue(r.to ?? '') });
        if (r.change === 'ruleChanged') values.rule = msg(`studio_golive.rule_${(r.rule ?? '').replace(' ', '_')}`);
        return said({ key: `${code}:${subject}`, code, need, subject }, `studio_golive.${code}`, values);
    });
}

/** The line of a round without a verdict, by why it has none: what happens next, never only "wait". */
const PENDING_KEY: Readonly<Record<string, string>> = Object.freeze({ not_run: 'tests_not_run', running: 'tests_running', infra: 'tests_infra' });

function redLine(v: RoundVerdict, failing: string[]): GateLine {
    const base = { key: 'tests_red', code: 'tests_red', need: 'ack' as Need };
    if (failing.length) return said(base, v === 'failed' ? 'studio_golive.tests_failed_named' : 'studio_golive.tests_broken_named', { names: failing, count: failing.length });
    return said(base, v === 'failed' ? 'studio_golive.tests_failed' : 'studio_golive.tests_broken');
}

function testLines(input: JudgeInput): GateLine[] {
    if (input.policy === 'off' || !input.round) return [];
    const out: GateLine[] = [];
    const v = input.round.verdict;
    if (RED.has(v)) out.push(redLine(v, input.round.failing ?? []));
    // A round that cannot finish on this server (no renderer for component tests) says what is missing.
    const pendingKey = v === 'infra' && input.round.noRenderer ? 'tests_infra_no_renderer' : PENDING_KEY[v];
    if (PENDING.has(v)) out.push(said({ key: 'tests_pending', code: PENDING_KEY[v], need: 'wait' }, `studio_golive.${pendingKey}`));
    for (const t of input.removedTests ?? []) {
        out.push(said({ key: `test_removed:${t.id}`, code: 'test_removed', need: 'ack', subject: t.id }, 'studio_golive.test_removed', { name: t.name }));
    }
    return out;
}

/**
 * Under `block` a publication's data model changes are acknowledged by a second person, one line
 * per part they name (`model_change:<part>`); a part with several changes says them together.
 */
function modelLines(input: JudgeInput): GateLine[] {
    if (input.policy !== 'block' || !input.modelChanges?.length) return [];
    const byPart = new Map<string, Array<{ id: string; text: string; msg?: Msg }>>();
    for (const c of input.modelChanges) byPart.set(c.id, [...(byPart.get(c.id) ?? []), c]);
    return [...byPart].map(([part, list]) => {
        const base = { key: `model_change:${part}`, code: 'model_change', need: 'ack' as Need, subject: part };
        if (list.length === 1) return { ...base, text: list[0].text, ...(list[0].msg ? { msg: list[0].msg } : {}) };
        const msgs = list.map((c) => c.msg ?? c.text);
        return { ...base, text: list.map((c) => c.text).join(' '), msg: msg('studio_golive.model_part_lines', { lines: msgs }) };
    });
}

const pluralWord = (n: number): 'one' | 'many' => (n === 1 ? 'one' : 'many');

function sentenceOf(outcome: Outcome, lines: GateLine[], n: number, action: 'publish' | 'save' = 'publish', round?: RoundVerdict): { text: string; msg: Msg } {
    const word = action === 'save' ? 'save' : 'publish';
    // The sentence of one change and of several are two keys.
    const number = pluralWord(n);
    switch (outcome) {
        case 'baseline': return say('studio_golive.sentence_baseline');
        case 'blocked': {
            const fix = lines.find((l) => l.need === 'fix');
            return say(`studio_golive.sentence_blocked_${word}`, { line: fix?.msg ?? fix?.text ?? '' });
        }
        case 'needs_reason': return say('studio_golive.sentence_needs_reason', { count: n });
        case 'needs_second_person': return say(`studio_golive.sentence_second_person_${word}_${number}`, { count: n });
        case 'needs_ack': return say(`studio_golive.sentence_needs_ack_${word}_${number}`, { count: n });
        // What the round does now: none yet (publishing starts it), it runs, or it could not run.
        case 'wait': return say(round === 'running' ? 'studio_golive.sentence_wait_running' : 'studio_golive.sentence_wait_start');
        default: return say(`studio_golive.sentence_pass_${word}`);
    }
}

/** The codes of the lines with their counts; a first publication's summary counts the lines it folds. */
function countCodes(lines: GateLine[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const l of lines) for (const [code, n] of Object.entries(l.folds ?? { [l.code]: 1 })) counts[code] = (counts[code] ?? 0) + n;
    return counts;
}

function outcomeOf(lines: GateLine[], missingAcks: string[], missingReasons: AppName[], policy: Policy): Outcome {
    if (lines.some((l) => l.need === 'fix')) return 'blocked';
    if (missingReasons.length) return 'needs_reason';
    if (missingAcks.length) return policy === 'block' ? 'needs_second_person' : 'needs_ack';
    if (lines.some((l) => l.need === 'wait')) return 'wait';
    return 'pass';
}

/** The verdict: what stops the publication, and what each finding needs. */
export function judge(input: JudgeInput): Judgement {
    const book = input.names ?? emptyBook();
    const contract = contractLines(input.contract);
    const lines = [
        ...buildLines(input.build), ...(input.firstPublication ? firstPublicationLines(contract, input.firstPublication) : contract),
        ...(input.publicReads ?? []), ...nameLines(input.removed, input.reasons, book), ...modelLines(input),
        ...liveLines(input.liveReads ?? [], input.policy, book), ...testLines(input),
        ...(input.advice ?? []).map((l) => ({ ...l, need: 'info' as Need })),
    ];
    const counts = countCodes(lines);
    if (input.exempt) {
        const shown = lines.map((l) => ({ ...l, need: (l.need === 'fix' ? 'fix' : 'info') as Need }));
        const blocked = shown.some((l) => l.need === 'fix');
        const outcome: Outcome = blocked ? 'blocked' : 'baseline';
        const s = sentenceOf(outcome, shown, 0);
        return { outcome, policy: input.policy, sentence: s.text, sentenceMsg: s.msg, lines: shown, missingAcks: [], missingReasons: [], counts };
    }
    const given = new Set(input.policy === 'block' ? input.secondAcks ?? [] : [...(input.acks ?? []), ...(input.secondAcks ?? [])]);
    const missingAcks = lines.filter((l) => l.need === 'ack' && !given.has(l.key)).map((l) => l.key);
    const missingReasons = withoutReason(input.removed, input.reasons);
    const outcome = outcomeOf(lines, missingAcks, missingReasons, input.policy);
    const n = outcome === 'needs_reason' ? missingReasons.length : missingAcks.length;
    const s = sentenceOf(outcome, lines, n, input.action, input.round?.verdict);
    return { outcome, policy: input.policy, sentence: s.text, sentenceMsg: s.msg, lines, missingAcks, missingReasons, counts };
}

/** The acknowledgements a passing judgement used: codes and counts only, for the publication audit. */
export function ackCounts(j: Judgement, acks: string[], secondAcks: string[]): Record<string, number> {
    const given = new Set([...acks, ...secondAcks]);
    return countCodes(j.lines.filter((l) => l.need === 'ack' && given.has(l.key)));
}
