import { createContext, useContext } from 'react';
import type { ToolDraft } from './ghostCellDraft';
import type { RevealCue } from '../chat/useBuilderTurn';
import type { BuilderEngine, BuilderTodo, BuilderTurn } from '@/hooks/builderStream';

/** The words of the last activity row. */
export interface BuildCueCall {
    name?: string;
    title?: string;
    detail?: string | null;
    added?: unknown;
    ok?: boolean;
}

/** Where a phased build is: step `index` of `total` (unknown until the plan says), with its label. */
export interface BuildPhaseInfo {
    index?: number;
    total?: number | null;
    label?: string | null;
}

/** Closing feedback is based on actual persisted drafts, approval requests and checks. */
interface BuildOutcome {
    at: number;
    saved: boolean;
    failed: boolean;
    needsAttention: boolean;
    awaitingInput: boolean;
}

/** The live build, as the chat pane publishes it. */
export interface BuildCueValue {
    running: boolean;
    previews?: Partial<Record<'desktop' | 'tablet' | 'mobile', string>>;
    outcome?: BuildOutcome;
    startedAt: number | null;
    phase: 'building' | 'checking' | 'finishing';
    lastCall: BuildCueCall | null;
    skipped: string | null;
    todos: BuilderTodo[];
    phaseInfo: BuildPhaseInfo | null;
    engine: BuilderEngine | null;
    turn: BuilderTurn | null;
    toolDraft: ToolDraft | null;
    reveal: RevealCue | null;
    finalized: boolean;
    stopped: boolean;
    componentCount: number;
    screenCount: number;
}

/**
 * App Studio editor — the live build, seen from the canvas.
 *
 * The AI chat pane owns the stream; the canvas draws the film. This is the
 * one-way bridge between them (the sibling of EditorChromeContext, which
 * points the other way): BuilderChatPane publishes a `buildCue` through the
 * shell (`chrome.publishBuildCue`), the shell provides it here, and the
 * canvas reads it for the banner, the ghost cell and the camera.
 *
 * The cue is built ONCE per tool call / plan event / turn milestone, never per
 * streamed token, so the canvas does not re-render on every character:
 *   {
 *     running, startedAt, phase: 'building'|'checking'|'finishing',
 *     lastCall: { name, title, detail, added, ok } | null,   // words of the activity row
 *     todos, phaseInfo, engine, turn, toolDraft,
 *     reveal: { plan, at } | null,                           // what the canvas is dealing
 *     finalized, stopped, skipped, outcome, componentCount, screenCount,
 *   }
 * Null when no build is running and no farewell is due.
 *
 * The SCREEN being built is not part of the cue: the canvas resolves it from
 * `toolDraft.parentId` / `lastCall.added` / `reveal` against its live
 * definition (inside useBuildFollow). The camera and the banner use this
 * single resolution so they stay in sync as new screens appear.
 */
export const BuildCueContext = createContext<BuildCueValue | null>(null);

export function useBuildCue(): BuildCueValue | null {
    return useContext(BuildCueContext);
}
