/**
 * The run status vocabulary: one table from status word to label, tone and
 * glyph, plus the skip nuance for recorded steps.
 *
 * The status table is a port of agent-hub/src/components/shared/statusTokens.ts
 * — the same statuses, the same i18n keys, the same aliases, the same "unknown
 * degrades to idle" rule, the same split between the two kinds of skip. It is
 * duplicated rather than derived for the same reason tokens.ts is: there is no
 * build step that could share a Lucide-and-Tailwind table with a React Native
 * StyleSheet, and a phone that invents its own word for `error` makes two
 * screens of one product disagree about what happened. statusLockstep.test.ts
 * reads the web table and fails when the two drift.
 *
 * Two things this port used to get wrong, both now pinned by that test:
 *   - `pinned` and `info` were simply missing, so a pinned step read as "Idle"
 *     on the phone and as "Frozen data" on the desktop;
 *   - `running` and `paused` shared one warning tone, so a schedule doing work
 *     right now and one somebody had switched off looked the same — while the
 *     Cowork tab three files away already drew a paused schedule grey.
 *
 * Labels leave as a KEY plus its English, never as a finished word: the phone
 * has a catalogue too (src/core/i18n), and a table that handed out English would
 * make every status on every screen untranslatable.
 */

import type { TranslateFn } from '@/core/i18n';
import { own, skipGroupOfStep, type RunStepLike, type SkipGroup } from '@/shared/runs/mirror/stepStatus';
import { runPhase, type RunPhaseInput } from '@/shared/runs/runPhase';
import type { IconName } from '@/shared/ui';

import type { AutomationRun, AutomationRunStep, RunStatus } from './types';

/** The UI kit's tones this table uses (`Tone` in shared/ui/tones.ts). */
export type StatusTone = 'neutral' | 'success' | 'warning' | 'error' | 'pinned' | 'ai';

export interface StatusToken {
    /** i18n key — render with `statusLabel(t, token)`, never raw. */
    labelKey: string;
    /** English fallback, passed as the translator's second argument. */
    labelEn: string;
    tone: StatusTone;
    /** The web table's Lucide glyph for the status (statusLockstep.test.ts checks it). */
    icon: IconName;
    /** True while the run is still moving — the caller may animate or poll. */
    live: boolean;
}

export function runStatusOf(run: Pick<AutomationRun, 'status' | 'outcome'>): RunStatus {
    return run.status === 'success' && run.outcome?.code === 'partial' ? 'partial' : run.status;
}

const TOKENS: Record<string, StatusToken> = {
    success: { labelKey: 'run_status.success', labelEn: 'Finished', tone: 'success', icon: 'CircleCheck', live: false },
    error: { labelKey: 'run_status.error', labelEn: 'Failed', tone: 'error', icon: 'CircleX', live: false },
    // Blue, not amber: doing work is not a warning, and while it was one the
    // colour that should mean "look at this" was on the commonest state there
    // is. `ai` is the step-family blue, not the org's brandable accent.
    running: { labelKey: 'run_status.running', labelEn: 'Running', tone: 'ai', icon: 'LoaderCircle', live: true },
    queued: { labelKey: 'run_status.queued', labelEn: 'Waiting to start', tone: 'neutral', icon: 'Clock', live: true },
    // Neutral, like `queued` — neither is doing anything and neither is a
    // problem. The glyph and the word are what tell them apart.
    paused: { labelKey: 'run_status.paused', labelEn: 'Paused', tone: 'neutral', icon: 'Pause', live: false },
    cancelled: { labelKey: 'run_status.cancelled', labelEn: 'Stopped', tone: 'neutral', icon: 'Power', live: false },
    awaiting_approval: { labelKey: 'run_status.awaiting_approval', labelEn: 'Waiting for approval', tone: 'warning', icon: 'ShieldQuestionMark', live: true },
    awaiting_time: { labelKey: 'run_status.awaiting_time', labelEn: 'Waiting until the selected time', tone: 'warning', icon: 'Clock', live: true },
    awaiting_callback: { labelKey: 'run_status.awaiting_callback', labelEn: 'Waiting for an external callback', tone: 'warning', icon: 'Clock', live: true },
    awaiting_form: { labelKey: 'run_status.awaiting_form', labelEn: 'Waiting for a form', tone: 'warning', icon: 'ClipboardList', live: true },
    // A step that never ran because it is switched off — a setting, not an
    // outcome, and never a reason to colour an automation.
    skipped: { labelKey: 'run_status.skipped', labelEn: 'Skipped', tone: 'neutral', icon: 'CircleMinus', live: false },
    // A step that DID run and found nothing to do. The one skip worth amber.
    partial: { labelKey: 'run_status.partial', labelEn: 'Incomplete', tone: 'warning', icon: 'TriangleAlert', live: false },
    nothing_to_do: { labelKey: 'run_status.nothing_to_do', labelEn: 'Nothing to do', tone: 'warning', icon: 'TriangleAlert', live: false },
    handled_error: { labelKey: 'run_status.handled_error', labelEn: 'Recovered', tone: 'warning', icon: 'ShieldCheck', live: false },
    pinned: { labelKey: 'run_status.pinned', labelEn: 'Frozen data', tone: 'pinned', icon: 'Pin', live: false },
    // `pinned`'s twin: the author TYPED this payload instead of capturing it.
    // Same tone, different word — a fabricated value must never read as a real
    // capture. The step editor's Output pane makes one (flow-editor
    // nodeEditor/outputEdit.ts); it lives here because the two tables must
    // hold the same statuses (statusLockstep.test.ts).
    edited: { labelKey: 'run_status.edited', labelEn: 'Edited', tone: 'pinned', icon: 'Pencil', live: false },
    warning: { labelKey: 'run_status.warning', labelEn: 'Warning', tone: 'warning', icon: 'TriangleAlert', live: false },
    info: { labelKey: 'run_status.info', labelEn: 'Info', tone: 'ai', icon: 'Info', live: false },
    idle: { labelKey: 'run_status.idle', labelEn: 'Idle', tone: 'neutral', icon: 'Clock', live: false },
};

/** The `idle` fallback is the whole point — never throw on a new server state. */
export function statusToken(status: RunStatus | null | undefined): StatusToken {
    const idle = TOKENS.idle as StatusToken;
    if (!status) return idle;
    const lower = String(status).toLowerCase();
    // Server-side aliases, same three the web table maps. `awaiting_confirm`
    // is the legacy first-run confirmation: no run reaches it any more, a row
    // from before still reads as one more decision (runPhase says the same).
    if (lower === 'failed') return TOKENS.error as StatusToken;
    // A Cowork run that finished without doing its work (server core/cowork/runOutcome.mts): a failure, never green.
    if (lower === 'incomplete') return TOKENS.error as StatusToken;
    if (lower === 'awaiting_confirm') return TOKENS.awaiting_approval as StatusToken;
    if (lower === 'paused_breakpoint') return TOKENS.paused as StatusToken;
    return own(TOKENS, lower) ?? idle;
}

/** The token's word, translated. `t` comes from `useTranslation()`. */
export function statusLabel(t: TranslateFn, token: StatusToken): string {
    return t(token.labelKey, token.labelEn);
}

/** True for a run that has not settled — drives polling and the live region. A pause is live too. */
export function isLiveStatus(status: RunStatus | null | undefined): boolean {
    return statusToken(status).live;
}

/**
 * True while a run is doing work (running or queued), not paused and not over:
 * what the run actions and the line over the flow branch on, read through the
 * web's runPhase (@/shared/runs/runPhase) rather than a status word.
 */
export function isMovingRun(run: RunPhaseInput | null | undefined): boolean {
    return runPhase(run).phase === 'running';
}

// ── Skips: which grey, which amber ──────────────────────────────────

export { SKIP_REASONS, skipGroupOfStep, type RunStepLike, type SkipGroup } from '@/shared/runs/mirror/stepStatus';

/** The token a skip group wears. Unknown → the neutral `skipped` token. */
export function tokenForSkip(group: SkipGroup | null | undefined): StatusToken {
    if (group === 'no_work') return TOKENS.nothing_to_do as StatusToken;
    if (group === 'pinned') return TOKENS.pinned as StatusToken;
    return TOKENS.skipped as StatusToken;
}

/**
 * The token for a recorded STEP row — `statusToken` plus the skip nuance.
 * Every surface that draws a step should use this; `statusToken` is for a run.
 */
export function tokenForStep(step: RunStepLike | AutomationRunStep | null | undefined): StatusToken {
    const status = step?.status ? String(step.status).toLowerCase() : '';
    if (status !== 'skipped') return statusToken(step?.status as RunStatus | null | undefined);
    return tokenForSkip(skipGroupOfStep(step));
}
