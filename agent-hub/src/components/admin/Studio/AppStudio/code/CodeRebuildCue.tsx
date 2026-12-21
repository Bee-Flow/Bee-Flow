import { RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { useEditorChrome } from '../editor/EditorChromeContext';
import { hasVisualComponents } from '../editor/visualIdentity';
import AskAiButton from '../inspector/AskAiButton';
import { useMayDo } from '../collab/buildRights';
import { useAppEditor, useInAppEditor } from '../state/AppEditorContext';
import type { CodeOverview } from './appCodeApi';
import { declaresCode, useAdoptCurrentBuild, useCodeBuildState, useRunCodeBuild } from './useCodeBuildState';

/** Stale with nothing to take over: the product has no build for the model and schemas of now. */
function needsBuild(overview: CodeOverview | undefined, visual: boolean): boolean {
    if (!overview || overview.off || overview.current) return false;
    return overview.stale === true || (visual && overview.build?.status === 'failed');
}

interface CueProps {
    appId: string | null;
    /**
     * `header` (next to the publish button): the button, its sentence for screen readers, and the
     * draft takes over a build the product made. `panel` (a panel that leads to publishing, such as
     * the safe field change): the sentence written out above the button; the header does the taking over.
     */
    variant?: 'header' | 'panel';
}

/**
 * Next to the header's publish button: when the data model or the component schemas changed
 * since the build the draft pins, and the product has no build for them (the rebuild after the
 * save failed, ran over the build budget or is still queued), it says the code must be built
 * again and offers the button. A build the product did make is taken into the draft by itself
 * (useAdoptCurrentBuild), so the cue then goes away. Publishing with a stale build is refused on
 * the server (appStudio/code/publishGate.mts); this says so before anyone tries.
 */
/** Build the code again, with whether it runs and what went wrong. */
function useRebuild(appId: string | null, overview: CodeOverview | undefined, visual: boolean, t: TranslateFn) {
    const runBuild = useRunCodeBuild(appId, overview, visual);
    const chrome = useEditorChrome();
    const failedText = visual ? t('studio_component_ui.update_failed', 'Could not update the components.') : t('studio_code.rebuild_failed', 'The code was built again but has problems. Open the code to see them.');
    const [building, setBuilding] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const run = async () => {
        setProblem(null);
        setBuilding(true);
        try {
            if (visual && (await chrome?.flush?.())?.ok === false) {
                setProblem(t('studio_component_ui.save_first', 'Save the latest changes before updating.'));
                return;
            }
            const out = await runBuild();
            if (out.status !== 'ok') setProblem(failedText);
        } catch (err) {
            setProblem(visual ? failedText : err instanceof Error ? err.message : String(err));
        } finally {
            setBuilding(false);
        }
    };
    const failed = visual && overview?.build?.status === 'failed';
    return { building, problem: failed && !building ? problem ?? failedText : problem, run };
}

interface CueState { visual: boolean; stale: boolean; building: boolean; problem: string | null; disabled: boolean; why: string; run: () => void }

function buttonLabel({ visual, building, problem }: CueState, t: TranslateFn) {
    if (!visual) return building ? t('studio_code.building', 'Building…') : t('studio_code.rebuild', 'Build code again');
    if (building) return t('studio_component_ui.updating', 'Updating…');
    return problem ? t('studio_component_ui.retry', 'Retry update') : t('studio_component_ui.update', 'Update components');
}

function RebuildButton({ state, whyId }: { state: CueState; whyId: string }) {
    const { t } = useTranslation();
    const { why, disabled, run, building } = state;
    return (
        <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-60"
            title={why ?? undefined}
            aria-describedby={whyId}
            disabled={disabled}
            onClick={run}
        >
            <RefreshCw className={`h-3.5 w-3.5${building ? ' animate-spin' : ''}`} aria-hidden="true" />
            {buttonLabel(state, t)}
        </button>
    );
}

/** Both places explain the same issue. The panel has room for a full sentence. */
function Cue({ state, panel }: { state: CueState; panel: boolean }) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const whyId = useId();
    const { stale, building, visual, problem, disabled, why } = state;
    return (
        <div className={panel ? 'flex flex-col items-start gap-1.5' : 'flex flex-wrap items-center gap-1.5'} data-code-rebuild-cue={panel ? 'panel' : 'header'}>
            <span id={whyId} className={panel ? 'text-sm text-[var(--text-primary)]' : 'sr-only'}>{why}</span>
            {problem && <span className="text-xs text-[var(--error-ink)]" role="alert">{problem}</span>}
            {stale || building ? <RebuildButton state={state} whyId={whyId} /> : null}
            {visual && problem && chrome?.hasAssistant && chrome.askAi && (
                <AskAiButton disabled={disabled} onClick={() => chrome.askAi?.(t('studio_component_ui.fix_request', 'Find and fix the component update problem. Preserve the layout, data connections, actions and permissions. Check the result.'))}>
                    {t('studio_component_ui.fix', 'Fix with AI')}
                </AskAiButton>
            )}
        </div>
    );
}

export default function CodeRebuildCue({ appId, variant = 'header' }: CueProps) {
    const { t } = useTranslation();
    const { definition, streamLock } = useAppEditor();
    const panel = variant === 'panel';
    // Only an app with code components asks for the build state.
    const { data: overview } = useCodeBuildState(declaresCode(definition) ? appId : null);
    useAdoptCurrentBuild(panel ? null : appId, overview);
    const visual = hasVisualComponents(definition);
    const { building, problem, run } = useRebuild(appId, overview, visual, t);
    const stale = needsBuild(overview, visual);
    if (!appId || !declaresCode(definition) || !(stale || building || (!visual && problem))) return null;
    const state: CueState = {
        visual, stale, building, problem, disabled: building || streamLock, run: () => { void run(); },
        why: visual ? t('studio_component_ui.update_hint', 'Update the components to use the latest changes before publishing.')
            : t('studio_code.rebuild_needed', 'The data model or the components changed since the code was built. Build the code again before you publish.'),
    };
    return <Cue state={state} panel={panel} />;
}

/**
 * The cue in a panel of the data model, which also opens outside an editor (then there is no draft
 * to build for, and it shows nothing), and only for someone who builds the code.
 */
export function PanelCodeRebuildCue({ appId }: { appId: string | null }) {
    const inEditor = useInAppEditor();
    const mayBuild = useMayDo('code_write');
    return inEditor && mayBuild ? <CodeRebuildCue appId={appId} variant="panel" /> : null;
}
