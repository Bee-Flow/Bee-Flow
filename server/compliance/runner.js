// @typecheck
/**
 * Compliance Runner — executes checks and persists their results.
 *
 * Check contract (see registry.js for full docs):
 *   - `scope: 'global' | 'per-source'`
 *     Per-source checks must also export `listSubjects(orgId) -> [{ id, label }]`.
 *     The runner invokes evaluate() once per subject, persisting one row each,
 *     and hands evaluate() the subject object exactly as listSubjects built it.
 *   - OPTIONAL: `retiresVanished: true` — the check's list is its WHOLE
 *     population, so a slot whose subject is no longer listed is retired
 *     (one `not_applicable {retired:true}` row, worded by `retiredDetails`).
 *     Such a check may return `{ subjects, complete: false }` for a run that
 *     hit its own limit; that run retires nothing. See _asListing.
 *   - An optional listCoverage() reports what was and was not examined.
 *     coverage.js defines that contract and the score snapshot summary.
 *
 * Only active regulations run. Every step has a wall-clock budget. Failure
 * to list subjects means unknown coverage, never an empty population.
 * A verdict gets its own evidence row and coverage occupies a separate slot.
 */

const crypto = require('crypto');
const registry = require('./registry');
const { AsyncLocalStorage } = require('node:async_hooks');
const { includesCheck, regulationsFor } = require('./selection');

/** @type {AsyncLocalStorage<import('./selection').Selection>} */
const measurement = new AsyncLocalStorage();

const { withRunReads } = require('./lib/runReads.mts');
const frameworks = require('./frameworks');
const frameworkPolicy = require('./frameworkPolicy');
const complianceStore = require('../stores/complianceStore');
const { computeScore, scoresByFramework, scoreNumbers, SNAPSHOT_COLUMN } = require('./score');
const { onEvidenceWriteFailed } = require('./evidence/writeFailures');
const { errorShape: _errorShape, errorLabel: _errorLabel, stackFrames: _stackFrames } = require('./lib/errorShape');
const { COVERAGE_SCOPE, coverageVerdict, coverageFailure, coverageSummary } = require('./coverage');
const log = require('../telemetry/log');
const { bestEffort } = require('../utils/bestEffort');
const { SECURITY_TXT_CHECK, canFixSecurityTxt } = require('./securityTxtPolicy');

// Wall-clock budget per evaluate(). Env override exists for tests and for a
// self-hosted box whose telemetry probes are slow — not a tuning knob.
const CHECK_TIMEOUT_MS = require('../utils/envNumber.mts').envInt('COMPLIANCE_CHECK_TIMEOUT_MS', 30_000);
const DEBUG = process.env.COMPLIANCE_RUNNER_DEBUG === '1';

class FrameworkDisabledError extends Error {
    /**
     * @param {string} regulation
     */
    constructor(checkId, regulation) {
        super(`Check ${checkId} belongs to ${regulation}, which is not active for this organisation`);
        this.name = 'FrameworkDisabledError';
        this.code = 'framework_disabled';
        this.status = 409;
        this.regulation = regulation;
        this.body = { error: 'framework_disabled', check_id: checkId, regulation, framework: frameworks.frameworkIdOf(regulation) };
    }
}

function _hashPayload(payload) {
    return crypto.createHash('sha256')
        .update(JSON.stringify(payload || {}))
        .digest('hex');
}

/**
 * @param {number} ms
 */
function _humanTimeout(ms) {
    return ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`;
}

/**
 * The sentence a timed-out step records, built from our own constants only.
 * @param {string} label
 */
function _timeoutText(label) {
    return `${label} timed out after ${_humanTimeout(CHECK_TIMEOUT_MS)}`;
}

/**
 * THROWN ERRORS. A check's evaluate() reads the database, and since
 * several readers (observedOperators.fromActivityLog, the Art. 30 list
 * functions) rethrow instead of swallowing. The error's message never reaches
 * the result row, its details, the evidence chain or the log; only its class
 * and code do (lib/errorShape.js). The log line names the check, which is the
 * reference the fixed details sentence points to.
 */
const CHECK_EXCEPTION_DETAILS = 'The check stopped with an error; see the server log for the reference.';

/**
 * What of a subject enters the evidence chain: its id and nothing else.
 *
 * The chain is append-only and can never be corrected, so a subject's LABEL —
 * a project name that is a client's name, an agent called after a person —
 * must not be written into it. The id is enough to join back to the live
 * record, whose current name the Compliance Center resolves at read time; the
 * check's own evidence is responsible for carrying ids and counts only.
 * @param {{ id: string; } | null} subject
 */
function _evidenceSubject(subject) {
    if (!subject) return null;
    return { id: subject.id ?? null };
}

/** Longest subject label kept on a result row. */
const SUBJECT_LABEL_MAX = 120;

/**
 * The evidence as the RESULT ROW (compliance_checks, the latest-row view the
 * check table reads) stores it: with the subject's label as `subject_label`,
 * so a per-subject row can say which agent or automation it is about. Those
 * labels are the org's own configuration (an agent's or automation's title),
 * and the row is not the chain: the ledger payload keeps `_evidenceSubject`,
 * id only. A check that already wrote its own `subject_label` keeps it.
 * @param {{ id: string, label?: unknown } | null} subject
 */
function _rowEvidence(evidence, subject) {
    const label = typeof subject?.label === 'string' ? subject.label.trim().slice(0, SUBJECT_LABEL_MAX) : '';
    if (!label) return evidence;
    const base = evidence && typeof evidence === 'object' && !Array.isArray(evidence) ? evidence : {};
    if (typeof base.subject_label === 'string' && base.subject_label) return evidence;
    return { ...base, subject_label: label };
}

/** @param {import('./selection').CheckMapping} check */
function measuredScope(check) {
    const active = measurement.getStore();
    if (!active) return {};
    return {
        scope_revision: active.scopeRevision ?? null,
        measured_regulations: [...regulationsFor(check)].filter(reg => reg && active.has(reg)),
    };
}

/**
 * Persist one result row + its evidence link. `scope` overrides the slot the
 * row occupies; without it the slot is derived from the subject, which is what
 * every check verdict does. The coverage row passes its own slot so it sits
 * beside the check's verdicts instead of overwriting one of them.
 * @param {string} runType
 * @param {{ id: string; } | null} subject
 * @param {{ type: string; id: string; } | null} [scope]
 * @param {string} orgId
 */
async function _persistResult(check, orgId, result, runType, subject, scope = null) {
    const scopeType = scope?.type || (subject ? 'per-source' : 'global');
    const scopeId = scope ? (scope.id ?? null) : (subject?.id || null);
    await complianceStore.recordCheckResult({
        organization_id: orgId,
        check_id: check.id,
        regulation: check.regulation,
        ...measuredScope(check),
        article: check.article,
        severity: check.severity,
        status: result.status,
        evidence: _rowEvidence(result.evidence, subject),
        details: result.details,
        scope_type: scopeType,
        scope_id: scopeId,
        run_type: runType,
    });
    // Immutable audit row — Art. 5(2) accountability. The store chains it
    // (evidence/chain.js) and returns { id, seq, hash }; the runner only
    // supplies the payload and its own hash of it.
    const payload = {
        status: result.status,
        evidence: result.evidence,
        details: result.details,
        run_type: runType,
        subject: _evidenceSubject(subject),
    };
    // The chain append can fail on its own after the result row landed (a lock
    // timeout, a terminated backend). That must neither abort the rest of the
    // org's sweep nor vanish: writeFailures counts the hole, and verifyChain
    // reports it as write_failures.
    const evidenceRow = {
        organization_id: orgId,
        check_id: check.id,
        subject_type: scopeType,
        subject_id: scopeId,
        hash: _hashPayload(payload),
        payload,
    };
    await complianceStore.addEvidence(evidenceRow).catch(onEvidenceWriteFailed(evidenceRow));
}

/**
 * listSubjects() under the same wall clock as evaluate(): a hung listing must not stall the sweep.
 * @param {string} orgId
 */
function _listSubjectsTimed(check, orgId) {
    return _withTimeout(
        Promise.resolve().then(() => check.listSubjects(orgId)),
        CHECK_TIMEOUT_MS,
        'listSubjects',
    );
}

/**
 * evaluate() under a wall clock. The timer is cleared as soon as the race
 * settles, so a finished check leaves nothing behind (deliberately not
 * unref'd: an unref'd timer lets the event loop drain mid-race). A check that
 * finishes after the deadline has its result dropped — the fail row is
 * already written.
 * @param {number} ms
 * @param {string} label
 */
function _withTimeout(promise, ms, label) {
    /** @type {NodeJS.Timeout | null} */
    let timer = null;
    const clock = new Promise((_, reject) => {
        timer = setTimeout(() => {
            const e = new Error(`${label} timed out after ${_humanTimeout(ms)}`);
            e.code = 'check_timeout';
            reject(e);
        }, ms);
    });
    return Promise.race([promise, clock]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * @param {string} orgId
 */
async function _runSafe(check, orgId, subject) {
    const started = Date.now();
    try {
        const r = await _withTimeout(
            Promise.resolve().then(() => check.evaluate(orgId, subject || null)),
            CHECK_TIMEOUT_MS,
            'check',
        );
        if (DEBUG) log.debug(`[ComplianceRunner] ${check.id}${subject?.id ? `#${subject.id}` : ''} ${r?.status || 'not_applicable'} in ${Date.now() - started} ms`);
        return {
            status: r?.status || 'not_applicable',
            evidence: r?.evidence || {},
            details: r?.details || null,
        };
    } catch (e) {
        const ms = Date.now() - started;
        if (e?.code === 'check_timeout') {
            log.warn(`[ComplianceRunner] ${check.id} timed out after ${ms} ms`);
            return {
                status: 'fail',
                evidence: { error: 'timeout', timeout_ms: CHECK_TIMEOUT_MS, elapsed_ms: ms },
                details: _timeoutText('check'),
            };
        }
        // The log names the check (the reference the details point to), the
        // error's class and code and where it was thrown; see THROWN ERRORS.
        const shape = _errorShape(e);
        log.error(`[ComplianceRunner] ${check.id} threw ${_errorLabel(e)}`, _stackFrames(e));
        return {
            status: 'fail',
            evidence: { error: 'check_exception', name: shape.name, code: shape.code },
            details: CHECK_EXCEPTION_DETAILS,
        };
    }
}

/**
 * Ask a check what its whole population is, and record the part of it the
 * check never examined — as an ordinary result row, so it is in the score.
 *
 * A listCoverage() that throws or times out does NOT mean "nothing is
 * missing". It means we do not know how much of this organisation the run
 * covered, and the row says so rather than quietly leaving the score looking
 * complete. Checks without listCoverage() are untouched; they simply declare
 * no population, and the snapshot summary counts them as neither covered nor
 * uncovered.
 * @param {string} runType
 * @param {string} orgId
 */
async function _runCoverage(check, orgId, runType) {
    if (typeof check.listCoverage !== 'function') return null;
    let result;
    try {
        const report = await _withTimeout(
            Promise.resolve().then(() => check.listCoverage(orgId)),
            CHECK_TIMEOUT_MS,
            'coverage',
        );
        if (!report || typeof report !== 'object') throw new Error('listCoverage returned no report');
        result = coverageVerdict(check, report);
    } catch (e) {
        // Same rule as _runSafe (THROWN ERRORS): class and code, never the message.
        log.warn(`[ComplianceRunner] ${check.id} listCoverage failed: ${_errorLabel(e)}`);
        result = coverageFailure(check, e, e?.code === 'check_timeout' ? _humanTimeout(CHECK_TIMEOUT_MS) : null);
    }
    return _persistCoverage(check, orgId, runType, result);
}

// Without a listCoverage contract, the only coverage slot is an earlier
// listing failure. Clear it once on recovery without inventing a passing check.
async function _clearListingFailure(check, orgId, runType) {
    if (typeof complianceStore.getCheckHistory !== 'function') return;
    try {
        const [last] = await complianceStore.getCheckHistory(orgId, check.id, 1, { scopeId: COVERAGE_SCOPE });
        if (last?.scope_type === COVERAGE_SCOPE && last.evidence?.unknown) {
            await _persistCoverage(check, orgId, runType, {
                status: 'not_applicable', evidence: { retired: true }, details: 'The subject list could be read again.',
            });
        }
    } catch (e) {
        log.warn(`[ComplianceRunner] ${check.id} coverage recovery failed: ${_errorLabel(e)}`);
    }
}

async function _persistCoverage(check, orgId, runType, result) {
    const row = { check_id: check.id, regulation: check.regulation, scope: COVERAGE_SCOPE, subject: null, ...result };
    await _persistResult(check, orgId, result, runType, null, { type: COVERAGE_SCOPE, id: COVERAGE_SCOPE });
    return row;
}

/**
 * What a check's listSubjects() answered, in one shape: the subjects, and
 * whether that list is the check's WHOLE population — the only kind of list
 * that may retire a slot (see _retireVanished).
 *
 * A list is complete only when BOTH of these hold:
 *   - the check opted in with `retiresVanished: true`. Most checks list a
 *     capped window (the 200 most recently updated pages, the 500 newest
 *     automations) or swallow a failed read into `[]`; for them a subject that is
 *     missing from this run's list says nothing about whether it still exists,
 *     so their slots keep their last verdict, as they always did;
 *   - this particular run did not say otherwise: listSubjects may return
 *     `{ subjects, complete: false }` when it hit its own limit, and a subject
 *     flagged `capped: true` marks the list as a window too.
 *
 * Anything that is neither an array nor `{ subjects: [] }` is an empty list
 * that proves nothing.
 */
function _asListing(check, listed) {
    const optedIn = check.retiresVanished === true;
    let subjects = [];
    let complete = false;
    if (Array.isArray(listed)) {
        subjects = listed;
        complete = optedIn;
    } else if (listed && typeof listed === 'object' && Array.isArray(listed.subjects)) {
        subjects = listed.subjects;
        complete = optedIn && listed.complete !== false;
    }
    if (complete && subjects.some(s => s && s.capped === true)) complete = false;
    return { subjects, complete };
}

/**
 * Retire the per-source slots whose subject `listSubjects` no longer returns.
 *
 * getLatestPerCheck keeps the newest row of every slot forever, so without
 * this a deleted project (or agent, or table) would keep its last warning in
 * the check table, the attention list, the rail count and the score, for good.
 * A full run of the check therefore writes ONE `not_applicable` row marked
 * `{retired:true}` into every slot it did not visit — once: a slot whose
 * newest row is already a retirement is left alone, so a subject that is gone
 * costs one row, not four a day.
 *
 * Only ever called with a COMPLETE subject list (_asListing). A list that
 * could not be read, or that is only a window of the population, retires
 * nothing: "we could not look" must never be written down as "it no longer
 * exists" — the row enters an evidence chain that can never be corrected.
 * The words are the check's own when it has them (`retiredDetails`): a team
 * chat whose AI was switched back to "on mention" did not stop existing.
 * @param {string} runType
 * @param {string} orgId
 */
async function _retireVanished(check, orgId, runType, liveIds) {
    if (typeof complianceStore.listLatestScopes !== 'function') return 0;
    let slots;
    try {
        slots = await complianceStore.listLatestScopes(orgId, check.id) || [];
    } catch (e) {
        log.warn(`[ComplianceRunner] ${check.id} could not read its slots to retire vanished subjects: ${_errorLabel(e)}`);
        return 0;
    }
    let retired = 0;
    for (const slot of slots) {
        if (!slot || slot.scope_type !== 'per-source' || slot.scope_id == null || slot.scope_id === '') continue;
        if (liveIds.has(String(slot.scope_id))) continue;
        if (slot.status === 'not_applicable' && slot.evidence && slot.evidence.retired === true) continue;
        const details = typeof check.retiredDetails === 'string' && check.retiredDetails ? check.retiredDetails : 'No longer exists.';
        const result = { status: 'not_applicable', evidence: { retired: true }, details };
        await _persistResult(check, orgId, result, runType, { id: String(slot.scope_id) });
        retired++;
    }
    if (retired && DEBUG) log.debug(`[ComplianceRunner] ${check.id} retired ${retired} vanished subject(s) for org="${orgId}"`);
    return retired;
}

/**
 * The check's own verdicts: one row for a global check, one per subject otherwise.
 * @param {string} runType
 * @param {string} orgId
 */
async function _runVerdicts(check, orgId, runType) {
    const results = [];
    if (check.scope === 'per-source' && typeof check.listSubjects === 'function') {
        let listing;
        try {
            const listed = await _listSubjectsTimed(check, orgId);
            if (!Array.isArray(listed) && !Array.isArray(listed?.subjects)) throw new TypeError('Invalid subject list');
            listing = _asListing(check, listed);
        } catch (e) {
            log.warn(`[ComplianceRunner] ${check.id} listSubjects failed: ${_errorLabel(e)}`);
            const failure = coverageFailure(check, e, e?.code === 'check_timeout' ? _humanTimeout(CHECK_TIMEOUT_MS) : null);
            // Do not call listCoverage after a failed listing. Its independent
            // population read cannot prove that this run examined anything.
            return [await _persistCoverage(check, orgId, runType, failure)];
        }
        const { subjects, complete } = listing;
        if (!subjects.length) {
            const naResult = { status: 'not_applicable', evidence: { subjects: 0 }, details: 'No subjects to evaluate.' };
            results.push({ check_id: check.id, regulation: check.regulation, scope: 'per-source', subject: null, ...naResult });
            await _persistResult(check, orgId, naResult, runType, null);
        }
        for (const subj of subjects) {
            const r = await _runSafe(check, orgId, subj);
            results.push({ check_id: check.id, regulation: check.regulation, scope: 'per-source', subject: subj, ...r });
            await _persistResult(check, orgId, r, runType, subj);
        }
        if (complete) await _retireVanished(check, orgId, runType, new Set(subjects.map(s => String(s?.id))));
        if (typeof check.listCoverage !== 'function') await _clearListingFailure(check, orgId, runType);
        return results;
    }
    const r = await _runSafe(check, orgId, null);
    results.push({ check_id: check.id, regulation: check.regulation, scope: 'global', subject: null, ...r });
    await _persistResult(check, orgId, r, runType, null);
    return results;
}

/**
 * Evaluate one check (expanding per-source subjects) and persist every row,
 * with its coverage row last. Returns the result rows.
 *
 * The coverage row runs AFTER the verdicts and never in place of them: a check
 * that can enumerate its population still has to judge the part of it it can
 * see, and the two answers are both wanted.
 * @param {string} runType
 * @param {string} orgId
 */
async function _runCheck(check, orgId, runType) {
    const results = await _runVerdicts(check, orgId, runType);
    if (results[0]?.scope === COVERAGE_SCOPE) return results;
    const coverage = await _runCoverage(check, orgId, runType);
    if (coverage) results.push(coverage);
    return results;
}

/**
 * Org-defined frameworks are DB rows evaluated by attestation, not registry
 * modules — compliance/custom/runner.js (Wave 1) walks them. Until it ships
 * its absence is harmless; once it does, whatever it returns under `scores`
 * ({ 'custom:<uuid>': n }) joins the snapshot.
 * @param {string} orgId
 * @param {string} runType
 */
async function _runCustom(orgId, runType, active) {
    let customRunner = null;
    try { customRunner = require('./custom/runner'); } catch { return null; }
    if (typeof customRunner?.runAll !== 'function') return null;
    try {
        return await customRunner.runAll(orgId, { runType, active, sameScope: () => sameScope(orgId, active) });
    } catch (e) {
        log.warn(`[ComplianceRunner] custom frameworks run failed for org="${orgId}": ${_errorLabel(e)}`);
        return null;
    }
}

/**
 * @param {string | number | null} orgId
 */
function _invalidateCounts(orgId) {
    // routes/compliance/counts.js caches /counts for 60 s per org; bust it so
    // the rail reflects this sweep. The module lands in Wave 1 — best-effort.
    try { require('./countsCache').invalidate(orgId); } catch (err) { bestEffort('compliance/runner:_invalidateCounts', err); /* not shipped yet */ }
}

/**
 * A sweep already inside a check can finish that check; later checks and
 * snapshots must stop when the persisted scope changes on any server.
 * @param {string} orgId
 * @param {import('./selection').Selection} active
 */
async function sameScope(orgId, active) {
    const row = await complianceStore.getControls(orgId);
    return row.enabled && (active.scopeRevision ?? null) === row.scope_revision;
}

// A first visit, a stale dashboard and the scheduler may ask simultaneously.
// Coalesce full automatic sweeps only. Manual and framework runs are explicit.
const scheduled = new Map();

/**
 * @param {string} orgId
 * @param {{runType?: string, frameworks?: string[] | null, req?: import('express').Request | null}} [opts]
 */
async function runAll(orgId, { runType = 'scheduled', frameworks: only = null, req = null } = {}) {
    const active = await frameworkPolicy.activeRegulations(orgId, req ? { req } : undefined);
    if (!active.size) return [];
    const run = () => measurement.run(active, () => sweepActive(orgId, runType, only, active));
    if (runType !== 'scheduled' || only || req) return run();
    const key = JSON.stringify([orgId, active.scopeRevision ?? null, [...active]]);
    if (scheduled.has(key)) return scheduled.get(key);
    const pending = run();
    scheduled.set(key, pending);
    try {
        return await pending;
    } finally {
        scheduled.delete(key);
    }
}

async function sweepActive(orgId, runType, only, active) {
    const restrict = Array.isArray(only) ? new Set(only) : null;
    const checks = registry.getAll().filter(c => includesCheck(c, active, restrict));

    const started = Date.now();
    const results = [];
    await withRunReads(orgId, async () => {
        for (const check of checks) {
            if (!await sameScope(orgId, active)) break;
            for (const row of await _runCheck(check, orgId, runType)) results.push(row);
        }
    });

    if (!await sameScope(orgId, active)) return [];
    const custom = (active.has(frameworks.CUSTOM_REGULATION) && (!restrict || restrict.has(frameworks.CUSTOM_REGULATION)))
        ? await _runCustom(orgId, runType, active)
        : null;

    if (DEBUG) log.debug(`[ComplianceRunner] org="${orgId}" ${checks.length} checks → ${results.length} rows in ${Date.now() - started} ms (active: ${[...active].join(',')})`);

    // One score snapshot per full sweep — powers the trend on the Overview
    // page. Best-effort: a snapshot failure never fails the run itself.
    const measured = [...results, ...(custom?.rows || [])];
    if (!restrict && measured.length && await sameScope(orgId, active)) {
        try {
            const overall = computeScore(measured);
            // One entry per ACTIVE built-in framework, keyed by framework id;
            // null where no row counts for it (a framework whose checks are all
            // still to be written) — NULL, not 100.
            const scores = scoreNumbers(scoresByFramework(measured, active));
            if (custom && custom.scores && typeof custom.scores === 'object') {
                for (const [id, s] of Object.entries(custom.scores)) {
                    if (frameworks.isCustomId(id)) scores[id] = typeof s === 'number' ? s : (s?.score ?? null);
                }
            }
            const snapshot = {
                organization_id: orgId,
                overall_score: overall.score,
                pass: overall.pass, warn: overall.warn, fail: overall.fail, na: overall.na,
                run_type: runType,
                scope_revision: active.scopeRevision ?? null,
                measured_regulations: [...active],
                scores,
                // What this number was computed over. Stored with the score
                // rather than derived later, because "the score as the org saw
                // it" and "how much of the org it covered" have to stay the
                // same pair forever — a trend point that lost its coverage
                // would be the false green again, one release later.
                coverage: coverageSummary(results),
            };
            // The three legacy columns are the same numbers under their old
            // names; an inactive (locked) core framework stays NULL.
            for (const [reg, col] of Object.entries(SNAPSHOT_COLUMN)) {
                snapshot[col] = scores[frameworks.frameworkIdOf(reg)] ?? null;
            }
            await complianceStore.recordScoreSnapshot(snapshot);
        } catch (e) {
            log.warn(`[ComplianceRunner] score snapshot failed: ${_errorLabel(e)}`);
        }
    }
    _invalidateCounts(orgId);
    return measured;
}

/**
 * Run the checks of ONE framework (by framework id: 'nis2', 'cra', …) —
 * invoked when an admin enables it, so the card scores right away instead of
 * at the next 6-hourly sweep. Same activity gate as runAll: a framework that
 * is not active yields no rows.
 * @param {string} orgId
 * @param {string} frameworkId
 * @param {{ runType?: string, req?: import('express').Request | null }} [opts]
 */
async function runFramework(orgId, frameworkId, opts = {}) {
    const regulation = frameworks.regulationOf(frameworkId);
    if (!regulation) throw new frameworkPolicy.UnknownFrameworkError(frameworkId);
    return runAll(orgId, { runType: 'manual', ...opts, frameworks: [regulation] });
}

/**
 * Re-judge changed subjects in one organisation. The caller passes the ids
 * and all their spellings, such as a bare id and `automation:<id>`.
 *
 * Discover membership once per check for the entire batch. Global verdicts,
 * coverage, vanished subjects and score snapshots require a complete run.
 * @param {string} orgId
 * @param {string[]} subjectIds
 */
async function runForSubject(orgId, subjectIds, { runType = 'event' } = {}) {
    const wanted = new Set(
        (Array.isArray(subjectIds) ? subjectIds : [subjectIds])
            .filter(v => v != null && String(v).trim() !== '')
            .map(String),
    );
    if (!orgId || !wanted.size) return [];

    const active = await frameworkPolicy.activeRegulations(orgId);
    return measurement.run(active, () => runSubjectsActive(orgId, wanted, runType, active));
}

async function runSubjectsActive(orgId, wanted, runType, active) {
    const out = [];
    for (const check of registry.getAll()) {
        if (check.scope !== 'per-source' || typeof check.listSubjects !== 'function') continue;
        if (!includesCheck(check, active)) continue;
        if (!await sameScope(orgId, active)) break;
        let subjects;
        try {
            subjects = _asListing(check, await _listSubjectsTimed(check, orgId)).subjects;
        } catch (e) {
            // One check that cannot enumerate its population must not stop the
            // others from judging this automation. Nothing is persisted for it —
            // its previous row stands, and the scheduled sweep will try again.
            log.warn(`[ComplianceRunner] ${check.id} listSubjects failed during subject review: ${_errorLabel(e)}`);
            continue;
        }
        for (const subj of subjects) {
            if (!subj || !wanted.has(String(subj.id))) continue;
            const r = await _runSafe(check, orgId, subj);
            await _persistResult(check, orgId, r, runType, subj);
            out.push({ check_id: check.id, scope: 'per-source', subject: subj, ...r });
        }
    }
    if (DEBUG) log.debug(`[ComplianceRunner] org="${orgId}" subject review (${wanted.size} ids) → ${out.length} rows`);
    if (out.length) _invalidateCounts(orgId);
    return out;
}

/**
 * Run a single check by id. For per-source checks, runs across all subjects
 * unless a `subjectId` is provided to scope down to one. Refuses a check
 * whose home framework is not active for the org — a manual "re-run" from
 * a stale tab must not write rows for a framework that was switched off.
 *
 * Without a `subjectId` this is a full run of that check, so — exactly like
 * the sweep — it retires the slots of subjects that are gone when the list is
 * complete. That is what makes the re-run after an auto-fix, or after an event
 * that changed who the subjects are, show the fixed state at once instead of
 * leaving the fixed subjects' last `fail` rows standing until the next sweep.
 * @param {string} orgId @param {string} checkId
 * @param {{ runType?: string, subjectId?: string | null, req?: import('express').Request | null }} [opts]
 */
async function runOne(orgId, checkId, { runType = 'manual', subjectId = null, req = null } = {}) {
    const check = registry.get(checkId);
    if (!check) throw new Error(`Unknown check: ${checkId}`);
    const active = await frameworkPolicy.activeRegulations(orgId, req ? { req } : undefined);
    if (!includesCheck(check, active) || !await sameScope(orgId, active)) {
        throw new FrameworkDisabledError(check.id, check.regulation);
    }
    return measurement.run(active, () => runOneActive(orgId, check, subjectId, runType));
}

async function runOneActive(orgId, check, subjectId, runType) {
    if (subjectId && check.scope === 'per-source' && typeof check.listSubjects === 'function') {
        const { subjects } = _asListing(check, await _listSubjectsTimed(check, orgId));
        const subject = subjects.find(s => String(s.id) === String(subjectId));
        if (!subject) {
            // A stale link must not overwrite the check's global slot.
            return { check_id: check.id, scope: 'per-source', subject: null,
                status: 'not_applicable', evidence: { subjects: 0 }, details: 'Subject not found.' };
        }
        const result = await _runSafe(check, orgId, subject);
        await _persistResult(check, orgId, result, runType, subject);
        _invalidateCounts(orgId);
        return { check_id: check.id, scope: 'per-source', subject, ...result };
    }
    const rows = await _runCheck(check, orgId, runType);
    _invalidateCounts(orgId);
    // Refresh coverage alongside verdicts, keeping the existing response
    // shape for callers that read a single subject's status directly.
    const verdicts = rows.filter(r => r.scope !== COVERAGE_SCOPE);
    if (!verdicts.length) return rows[0];
    const out = verdicts.map(({ regulation: _regulation, ...row }) => row);
    return out.length === 1 ? out[0] : { check_id: check.id, scope: 'per-source', results: out };
}

/** An option NAME worth recording: identifier-shaped, so a key cannot smuggle text in. */
const OPT_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

/**
 * Invoke a check's autoFix(orgId, opts) handler if defined and persist an
 * evidence row capturing the action for audit. Returns the autofix output.
 *
 * Same activity gate as runOne: a stale tab must not apply a switched-off
 * framework's fix. The check receives the full opts; the append-only chain
 * gets the subject id and the option NAMES only — the route forwards the
 * request body as it came, and free text in it must never become permanent.
 * @param {string} checkId
 * @param {string} orgId
 */
async function autoFix(orgId, checkId, opts = {}, req = null) {
    const check = registry.get(checkId);
    if (!check) throw new Error(`Unknown check: ${checkId}`);
    if (typeof check.autoFix !== 'function') {
        throw new Error(`Check ${checkId} does not support auto-fix`);
    }
    const active = await frameworkPolicy.activeRegulations(orgId, req ? { req } : undefined);
    // ISO and NIS2 can share the assessment, but only the host's active CRA
    // policy can authorize publishing its disclosure URL.
    if (check.id === SECURITY_TXT_CHECK && !canFixSecurityTxt(orgId, active)) {
        throw new FrameworkDisabledError(check.id, 'CRA');
    }
    if (!includesCheck(check, active) || !await sameScope(orgId, active)) {
        throw new FrameworkDisabledError(check.id, check.regulation);
    }
    const result = await check.autoFix(orgId, opts);
    const payload = {
        action: 'auto-fix',
        check_id: checkId,
        opts: { subjectId: opts?.subjectId ?? null },
        opt_keys: Object.keys(opts || {})
            .filter(k => k !== 'actorId' && OPT_KEY_RE.test(k))
            .sort()
            .slice(0, 20),
        result,
        actor: opts.actorId || null,
        at: new Date().toISOString(),
    };
    await complianceStore.addEvidence({
        organization_id: orgId,
        check_id: checkId,
        subject_type: 'auto-fix',
        subject_id: opts.subjectId || null,
        hash: _hashPayload(payload),
        payload,
    });
    return result;
}

module.exports = {
    runAll, runFramework, runOne, runForSubject, autoFix, FrameworkDisabledError, CHECK_TIMEOUT_MS, COVERAGE_SCOPE,
    // Exported for the tests: the pure pieces of the coverage answer
    // (compliance/coverage.js) and of "is this subject list the whole population".
    _coverageVerdict: coverageVerdict, _coverageSummary: coverageSummary, _asListing,
};

/**
 * @typedef {{ id: string, label?: string, capped?: boolean }} RunnerSubject
 * @typedef {{ status: string, evidence?: Record<string, unknown>, details?: string | null }} RunnerResult
 * @typedef {{ check_id: string, regulation?: string, scope: string, subject: RunnerSubject | null, status: string, evidence?: Record<string, unknown>, details?: string | null }} RunnerRow
 * @typedef {{ subjectId?: string | null, actorId?: string | null, [k: string]: unknown }} AutoFixOpts
 * A registered check as the runner uses it (registry.js documents the full contract).
 * @typedef {{
 *   id: string, regulation: string, article?: string, severity?: string, scope?: string,
 *   remediationLink?: string, retiresVanished?: boolean, retiredDetails?: string,
 *   evaluate: (orgId: string, subject: RunnerSubject | null) => Promise<RunnerResult> | RunnerResult,
 *   listSubjects?: (orgId: string) => Promise<RunnerSubject[] | { subjects: RunnerSubject[], complete?: boolean }>,
 *   listCoverage?: (orgId: string) => Promise<Record<string, any>>,
 *   autoFix?: (orgId: string, opts: AutoFixOpts) => Promise<unknown>,
 * }} RunnerCheck
 */
