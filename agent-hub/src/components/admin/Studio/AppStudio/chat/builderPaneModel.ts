/**
 * The AI builder chat pane's pure parts: the error-code copy, the data cache
 * families an AI turn invalidates, the auto-send rule, the component count the
 * build farewell reports, and the table a selection is bound to.
 */
import type { TranslateFn } from '@/hooks/useTranslation';
import type { BuildCueValue } from '../editor/BuildCueContext';
import type { SaveFailureKind } from '../editor/saveFailure';
import type { AppDefinition } from '../inspector/appDefinition';
import { findNode } from '../state/definitionOps';
import { plainLine } from './conversationCopy';

/** What a drafted request points at; each part of the editor that drafts one adds its kind. */
type DraftKind = 'test' | 'measure' | 'codeFile' | 'source' | 'visual' | 'recipeStep';

/** What the editor tells the builder about the request "Change with AI" drafted: where it points. */
export interface DraftContext {
    /** The kind of thing the request is about (absent: a component or an action, as before). */
    kind?: DraftKind;
    nodeId?: string;
    actionId?: string;
    event?: string;
    /** kind 'test': the test the request is about. */
    testId?: string;
    /** kind 'measure': the measure the request is about (its msr_ id). */
    measureId?: string;
    /** kind 'codeFile': the path of the code file the request is about. */
    filePath?: string;
    /** kind 'source': the source the request is about (its conn_ id). */
    sourceId?: string;
    /** kind 'recipeStep': the model table, the step in it (from 0) and the kind of the step. */
    tableId?: string;
    stepIndex?: number;
    stepKind?: string;
}

/**
 * The editor shell's handles for the chat pane (EditorChromeContext). Every
 * member is optional: the pane also mounts outside the shell (Playbooks).
 */
export interface EditorChrome {
    commitTurn?: (definition: AppDefinition | null | undefined) => void;
    markSaved?: (definition: AppDefinition | null | undefined, version: unknown) => void;
    flush?: () => Promise<{ ok?: boolean; error?: string; kind?: SaveFailureKind } | null | undefined | void>;
    /** Adopt a definition the server rewrote in another save; false when the tab kept unsaved edits. */
    adoptServerDefinition?: (definition: AppDefinition, version: number | string) => boolean;
    undoTurn?: () => void;
    /** Open the same version history as the editor header, with its normal permission and restore gates. */
    openVersions?: () => void;
    registerOpenVersions?: (open: () => void) => () => void;
    publishBuildCue?: (cue: BuildCueValue | null) => void;
    focusAiChat?: () => void;
    /** "Change with AI": draft a request in the composer (the person sends it). */
    askAi?: (text: string, context?: DraftContext) => void;
    /** The last drafted request; `n` counts them, so the same text twice still lands. */
    aiDraft?: { text: string; n: number; context?: DraftContext } | null;
    /** The Data area reports its open tab (null when it closes); a turn sends it as `dataView`. */
    reportDataArea?: (tab: string | null, visibleTab?: string) => void;
    /** The tab the user sees, independent of which server tool set handles its turns. */
    dataTab?: string | null;
    /** The open tab of the Data area, or null outside it. */
    dataArea?: () => string | null;
    /** A published recipe step or source, kept separate from row values and unsaved form input. */
    reportDataFocus?: (focus: DraftContext | null) => void;
    dataFocus?: () => DraftContext | null;
}

/**
 * The table a node is bound to, if any — from a record/records source binding
 * or a relation input's tableId. Used to ground an AI turn on the selection.
 */
export function boundTableIdFor(definition: AppDefinition | null | undefined, nodeId: string | null): string | null {
    if (!definition || !nodeId) return null;
    const found = findNode(definition, nodeId);
    const props = found?.node?.props;
    if (!props) return null;
    const src = props.source;
    if (src && typeof src === 'object' && (src.kind === 'records' || src.kind === 'record') && src.tableId) {
        return src.tableId;
    }
    return typeof props.tableId === 'string' ? props.tableId : null;
}

// React-query cache families that render the app's DATA side. When the AI
// mutates tables/rows/roles/datasets mid-stream (`data_model` SSE event),
// every family is invalidated so the canvas, TablesManager, QueryBuilder and
// RolesManager reflect the AI's work live. Keys must match:
//   bi/useAppTables.ts         → ['studio-app-tables', appId]
//   bi/useDatasets.ts          → ['studio-app-datasets', appId]
//   rbac/useAppRoles.js        → ['studio-app-schema', appId] + ['studio-app-members', appId]
//   runtime/useAppDataSource.js / AppDataScope → ['studio-app-data', appId]
export const DATA_QUERY_KEY_FAMILIES = (appId: string): Array<[string, string]> => [
    ['studio-app-tables', appId],
    ['studio-app-datasets', appId],
    ['studio-app-schema', appId],
    ['studio-app-members', appId],
    ['studio-app-data', appId],
    ['studio-warehouse', appId],
    ['studio-warehouse-models', appId],
    ['studio-measure-current', appId],
];

/** The app's tests (tests/testsApi.ts), read again when an AI turn ends: it may have written or run them. */
export const TESTS_QUERY_KEY_FAMILY = (appId: string): [string, string] => ['studio-app-tests', appId];

interface ErrorCopy {
    key: string;
    en: string;
    canRetry: boolean;
}

// Wave 6c: map the builder route's SSE error-taxonomy `code` to product copy
// and a retry affordance. `canRetry` gates a "Try again" button on the error
// item (only for the codes where re-sending the same turn can plausibly work).
// Unknown codes may carry human-readable guidance or a raw diagnostic.
// Keyed, not bare: every code's copy lives in both dictionaries so the pane
// answers in Dutch with the rest of the editor (i18nGuard check 8 hunts the
// bare-English table this used to be).
const ERROR_COPY: Record<string, ErrorCopy> = {
    context_full: { key: 'studio_conversation.context_full', en: 'The current request and your latest result need more space than this assistant has. Choose an assistant with a larger context window, or send a smaller request with fewer attachments.', canRetry: false },
    subscription_limit: { key: 'app_studio.builder.chat.err_subscription_limit', en: "You've reached your plan's AI limit. Upgrade your plan to keep building with AI.", canRetry: false },
    rate_limited: { key: 'app_studio.builder.chat.err_rate_limited', en: "You're sending build requests too quickly. Wait a moment, then try again.", canRetry: true },
    model_unavailable: { key: 'studio_conversation.unavailable', en: 'The assistant is unavailable. Try again in a moment.', canRetry: true },
    model_busy: { key: 'studio_conversation.model_busy', en: 'The AI service is limiting requests right now. I couldn’t finish this change. Wait a moment and try again.', canRetry: true },
    transient_upstream: { key: 'app_studio.builder.chat.err_transient_upstream', en: 'The AI provider had a brief hiccup. Your progress is saved — try again in a moment.', canRetry: true },
    model_rejected: { key: 'studio_conversation.rejected', en: 'The assistant couldn’t accept this request. Try rephrasing it or ask your administrator for help.', canRetry: false },
    model_truncated: { key: 'studio_conversation.shorten', en: 'The assistant couldn’t finish this request. Try asking for one change at a time.', canRetry: false },
    model_empty_reply: { key: 'studio_conversation.empty', en: 'The assistant didn’t reply. Try again or describe the change in fewer words.', canRetry: true },
    budget_exhausted: { key: 'app_studio.builder.chat.err_budget_exhausted', en: "I ran out of build turns for this request, but your progress is saved. Send another message and I'll keep going.", canRetry: true },
    validation_failed: { key: 'app_studio.builder.chat.err_validation_failed', en: "The app had validation errors the AI couldn't clear. Review the issues below and try again.", canRetry: false },
    save_conflict: { key: 'app_studio.builder.chat.err_save_conflict', en: 'The app changed in another tab while the AI was building. Reopen it and try again.', canRetry: false },
    internal: { key: 'app_studio.builder.chat.err_internal', en: 'The AI builder ran into an unexpected problem. Your progress is saved.', canRetry: false },
    // A team run (several agents on one app) is already building this app: one run per app at a time.
    team_plan_gone: { key: 'studio_team.plan_gone', en: 'This plan no longer waits for a start. Ask for a new plan.', canRetry: false },
    team_plan_stale: { key: 'studio_team.plan_stale', en: 'The app changed since this plan was made, so the plan no longer fits it. Ask for a new plan.', canRetry: false },
    // Team builds were turned off for this app's organisation after the pane offered them.
    team_build_off: { key: 'studio_team.off', en: 'Building with a team is turned off for this app.', canRetry: false },
    team_run_active: { key: 'studio_team.busy', en: 'Several agents are already building this app. Wait until that run has ended.', canRetry: true },
};

/** Only messages intended for the reader belong in the pane or error toast. */
export function friendlyBuilderError(code: string | null | undefined, raw: string | null | undefined, t: TranslateFn | null = null): { message: string; canRetry: boolean } {
    // The proposal gate already sends a translated, user-facing explanation.
    // Generic validation copy would lose the distinction between an interrupted
    // save, a render error and a failed interaction check.
    const explanation = plainLine(raw);
    if (code === 'validation_failed' && explanation) return { message: explanation, canRetry: false };
    const c: ErrorCopy | undefined = code && Object.hasOwn(ERROR_COPY, code) ? ERROR_COPY[code] : undefined;
    if (c) return { message: t ? t(c.key, c.en) : c.en, canRetry: c.canRetry };
    return { message: explanation || (t ? t('app_studio.builder.chat.err_generic', 'The AI builder ran into a problem.') : 'The AI builder ran into a problem.'), canRetry: false };
}

interface CountableNode {
    children?: CountableNode[];
}

/** Every component on every screen — the number the build farewell reports. */
export function countComponents(def: AppDefinition | null | undefined): number {
    let n = 0;
    const walk = (children: CountableNode[] | undefined) => { for (const c of children || []) { n += 1; if (Array.isArray(c.children)) walk(c.children); } };
    for (const scr of (def && def.screens) || []) for (const sec of scr.sections || []) walk(sec.children);
    return n;
}

/**
 * Should a pane mounted with `autoSend` fire it? Once, at mount, on a pane
 * with no conversation yet and nothing in flight — the same rule as the
 * automation builder's canAutoSend. A host remounts the pane (React `key`) to
 * fire again. Pure.
 */
export function canAutoSendApp({ autoSend, messageCount, busy }: { autoSend: unknown; messageCount?: number; busy?: boolean }): boolean {
    return typeof autoSend === 'string' && autoSend.trim() !== '' && !busy && (messageCount || 0) === 0;
}
