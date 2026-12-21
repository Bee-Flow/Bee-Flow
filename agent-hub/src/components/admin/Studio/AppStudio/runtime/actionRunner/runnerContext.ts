/**
 * What the runner's phases share: the hook's latest inputs (read through a
 * ref, so the callbacks stay identity-stable and never read stale data) and
 * the hook-owned writers.
 */
import type { UiStore } from '../uiState';
import type { EffectContext } from './applyEffects';
import type { DataState } from '../DataContext';
import type { BrowseEvent } from '../BrowserRunContext';
import type { ActionEntry, ActionState, EffectObject, RunnableAction, RunStep, Translate, Vars } from './core';
import type { ScreenTrail } from './screenTrail';
import type { ExpressionScope } from '../RuntimeContext';

/** Only an explicit false from the host refuses the move. Other return values are ignored. */
export type NavigateFn = (screenId: string, params?: unknown) => unknown;
export type RefreshFn = (target?: { tableId: string | null; datasetId: string | null }) => unknown;
export type ConfirmFn = (step: RunStep) => boolean | Promise<boolean>;
export type BrowseEventSink = (actionId: string, evt: BrowseEvent) => void;
export type BeforeServerStep = () => Promise<{ ok?: boolean; error?: string } | null | undefined | void>;

export interface RunnerDefinition {
    actions?: Record<string, RunnableAction>;
    screens?: unknown;
    variables?: unknown;
    [key: string]: unknown;
}

/** The hook's inputs as of the latest render. */
export interface LiveInputs {
    actionState: ActionState;
    vars: Vars;
    definition: RunnerDefinition | null | undefined;
    onNavigate?: NavigateFn | null;
    onBrowseEvent?: BrowseEventSink | null;
    confirm?: ConfirmFn | null;
    onRefresh?: RefreshFn | null;
    currentUser?: unknown;
    dataState?: DataState | null;
    forms?: Record<string, unknown> | null;
    screen?: Record<string, unknown> | null;
    beforeServerStep?: BeforeServerStep | null;
    /** The `ui` scope root as it is now (../uiState.ts); absent, step formulas have no `ui`. */
    readUi?: (() => unknown) | null;
    /** The screens this visit came through, for the `back` step (./screenTrail.ts). */
    screenTrail?: ScreenTrail | null;
    /** A step scope's `vars` with the derived variables (schema 3) worked out again; absent when none is declared. */
    deriveVars?: ((scope: ExpressionScope) => Vars) | null;
}

export interface RunnerContext {
    ui?: UiStore;
    appId: string | null;
    draft: boolean;
    tr: Translate;
    live: { readonly current: LiveInputs };
    alive: { readonly current: boolean };
    setEntry: (actionId: string, entry: ActionEntry) => void;
    setVar: (name: string, value: unknown) => void;
    applyEffects: (effects: EffectObject | null | undefined, ctx?: EffectContext) => Promise<void>;
    /** Background jobs this surface is following (one poll loop per job). */
    jobs?: Set<string>;
}
