/**
 * The limits and the model routing of one Investigate turn (the `swarm` chat tier), read from the environment.
 *
 * These are the INSTANCE values: the default and the ceiling. An organisation may lower them in the admin dashboard
 * (researchOrgLimits.mts researchLimitsFor, which every chat turn and app run reads); the character caps and
 * RESEARCH_CALL_TIMEOUT_MS stay env-only.
 *
 * Numbers: 0 means unlimited unless the name is a switch. Every value is read with envInt (utils/envNumber.mts):
 * unset, empty or invalid gives the default.
 *
 *   RESEARCH_MAX_STEPS            5        sub-questions in the first plan
 *   RESEARCH_PARALLEL             3        researchers at the same time (0 = every step at once)
 *   RESEARCH_WORKER_ROUNDS        6        tool rounds per researcher before its closing round
 *   RESEARCH_CALLS_PER_ROUND      4        tool calls per researcher round; more get a refusal
 *   RESEARCH_REVIEW               1        switch: one gap-check round (0 = off)
 *   RESEARCH_FOLLOWUP_STEPS       2        follow-up steps the gap check may add
 *   RESEARCH_MAX_MINUTES          10       wall clock for plan, research and review (soft stop, hard stop 60 s later)
 *   RESEARCH_MAX_TOKENS           1500000  input plus output tokens of planner, researchers and reviewer (soft stop)
 *   RESEARCH_WORKER_OUTPUT_TOKENS 8000     output cap per researcher call, never above the tier's cap (0 = the tier's)
 *   RESEARCH_TOOL_RESULT_CHARS    12000    characters of one tool result a researcher reads back
 *   RESEARCH_FINDINGS_CHARS       6000     notes kept per step
 *   RESEARCH_PREVIOUS_NOTES_CHARS 12000    earlier findings given to the planner and to answer mode
 *   RESEARCH_CONCURRENT_PER_USER  2        Investigate turns one person may run at once, per replica
 *   RESEARCH_CONCURRENT_PER_APP   2        Investigate runs of App Studio AI steps one app may have at once, per
 *                                          replica; a separate cap, so an app never takes the owner's chat slots
 *   RESEARCH_CALL_TIMEOUT_MS      600000   App Studio only: the time-out of one model call of an Investigate run (a
 *                                          deep-thinking writer may need minutes); the app's other AI calls keep
 *                                          STUDIO_AI_CALL_TIMEOUT_MS. 0 = none
 *   RESEARCH_CLARIFY              1        switch: 0 = never ask clarifying questions first
 *
 * Model routing, a tier key per role (empty = the default). A tier the person's groups do not allow, or one with no
 * model configured, falls down the ladder in researchModels.mts:
 *
 *   RESEARCH_TIER_PLANNER         fast           the plan
 *   RESEARCH_TIER_REVIEWER        fast           the gap check
 *   RESEARCH_TIER_LOOKUP          fast           a researcher on a step that finds and copies facts
 *   RESEARCH_TIER_ANALYSIS        thinking       a researcher on a step that has to reason over what it finds
 *   RESEARCH_TIER_WRITER          thinking       the answer to a simple or normal investigation
 *   RESEARCH_TIER_WRITER_COMPLEX  deep_thinking  the answer to a complex investigation
 *   RESEARCH_TIER_WRITER_LIGHT    fast           the answer when nothing was looked up (answer, clarify, no sources)
 */

import { envInt } from '../../../../utils/envNumber.mts';

export interface ResearchTiers {
    planner: string; reviewer: string; lookup: string; analysis: string;
    writer: string; writerComplex: string; writerLight: string;
}

export interface ResearchLimits {
    maxSteps: number; parallel: number; workerRounds: number; callsPerRound: number;
    review: boolean; followUpSteps: number; maxMinutes: number; maxTokens: number;
    workerOutputTokens: number; toolResultChars: number; findingsChars: number;
    previousNotesChars: number; concurrentPerUser: number; concurrentPerApp: number; callTimeoutMs: number; clarify: boolean;
    hardStopGraceMs: number;
    tiers: ResearchTiers;
}

/** How long a researcher still in flight may run after the time limit, before its call is cut. */
export const HARD_STOP_GRACE_MS = 60_000;

const TIER_DEFAULTS: ResearchTiers = Object.freeze({
    planner: 'fast', reviewer: 'fast', lookup: 'fast', analysis: 'thinking',
    writer: 'thinking', writerComplex: 'deep_thinking', writerLight: 'fast',
});

/** A tier key from the environment: trimmed, at most 80 characters; empty or unset gives the default. */
function envTier(name: string, fallback: string): string {
    const raw = process.env[name];
    const value = typeof raw === 'string' ? raw.trim().slice(0, 80) : '';
    return value || fallback;
}

function readTiers(): ResearchTiers {
    return {
        planner: envTier('RESEARCH_TIER_PLANNER', TIER_DEFAULTS.planner),
        reviewer: envTier('RESEARCH_TIER_REVIEWER', TIER_DEFAULTS.reviewer),
        lookup: envTier('RESEARCH_TIER_LOOKUP', TIER_DEFAULTS.lookup),
        analysis: envTier('RESEARCH_TIER_ANALYSIS', TIER_DEFAULTS.analysis),
        writer: envTier('RESEARCH_TIER_WRITER', TIER_DEFAULTS.writer),
        writerComplex: envTier('RESEARCH_TIER_WRITER_COMPLEX', TIER_DEFAULTS.writerComplex),
        writerLight: envTier('RESEARCH_TIER_WRITER_LIGHT', TIER_DEFAULTS.writerLight),
    };
}

/** The limits as the environment sets them now. */
export function researchLimits(): ResearchLimits {
    const n = (name: string, def: number) => envInt(name, def, { min: 0 });
    return {
        maxSteps: n('RESEARCH_MAX_STEPS', 5),
        parallel: n('RESEARCH_PARALLEL', 3),
        workerRounds: n('RESEARCH_WORKER_ROUNDS', 6),
        callsPerRound: n('RESEARCH_CALLS_PER_ROUND', 4),
        review: n('RESEARCH_REVIEW', 1) !== 0,
        followUpSteps: n('RESEARCH_FOLLOWUP_STEPS', 2),
        maxMinutes: n('RESEARCH_MAX_MINUTES', 10),
        maxTokens: n('RESEARCH_MAX_TOKENS', 1_500_000),
        workerOutputTokens: n('RESEARCH_WORKER_OUTPUT_TOKENS', 8000),
        toolResultChars: n('RESEARCH_TOOL_RESULT_CHARS', 12_000),
        findingsChars: n('RESEARCH_FINDINGS_CHARS', 6000),
        previousNotesChars: n('RESEARCH_PREVIOUS_NOTES_CHARS', 12_000),
        concurrentPerUser: n('RESEARCH_CONCURRENT_PER_USER', 2),
        concurrentPerApp: n('RESEARCH_CONCURRENT_PER_APP', 2),
        callTimeoutMs: n('RESEARCH_CALL_TIMEOUT_MS', 600_000),
        clarify: n('RESEARCH_CLARIFY', 1) !== 0,
        hardStopGraceMs: HARD_STOP_GRACE_MS,
        tiers: readTiers(),
    };
}

/** 0 is "no limit" for every number above. */
export const unlimited = (n: number): boolean => n === 0;
