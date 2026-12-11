import { RefreshCw } from 'lucide-react';
import { useId, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';
import { useAppEditor, useInAppEditor } from '../state/AppEditorContext';
import type { CodeOverview } from './appCodeApi';
import { declaresCode, useAdoptCurrentBuild, useCodeBuildState, useRunCodeBuild } from './useCodeBuildState';

/** Stale with nothing to take over: the product has no build for the model and schemas of now. */
const needsBuild = (overview: CodeOverview | undefined): boolean => !!overview && !overview.off && overview.stale === true && !overview.current;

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
function useRebuild(appId: string | null, overview: CodeOverview | undefined, failedText: string) {
    const runBuild = useRunCodeBuild(appId, overview);
    const [building, setBuilding] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const run = async () => {
        setProblem(null);
        setBuilding(true);
        try {
            const out = await runBuild();
            if (out.status !== 'ok') setProblem(failedText);
        } catch (err) {
            setProblem(err instanceof Error ? err.message : String(err));
        } finally {
            setBuilding(false);
        }
    };
    return { building, problem, run };
}

function RebuildButton({ building, disabled, why, whyId, onClick }: { building: boolean; disabled: boolean; why: string | null; whyId: string | undefined; onClick: () => void }) {
    const { t } = useTranslation();
    return (
        <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-60"
            title={why ?? undefined}
            aria-describedby={whyId}
            disabled={disabled}
            onClick={onClick}
        >
            <RefreshCw className={`h-3.5 w-3.5${building ? ' animate-spin' : ''}`} aria-hidden="true" />
            {building ? t('studio_code.building', 'Building…') : t('studio_code.rebuild', 'Build code again')}
        </button>
    );
}

interface CueState { stale: boolean; building: boolean; problem: string | null; disabled: boolean; why: string; run: () => void }

/** Next to the publish button: the button, its sentence for screen readers and in its tooltip. */
function HeaderCue({ stale, building, problem, disabled, why, run }: CueState) {
    const whyId = useId();
    return (
        <div className="flex items-center gap-1.5" data-code-rebuild-cue="header">
            {stale || building ? <RebuildButton building={building} disabled={disabled} why={why} whyId={whyId} onClick={run} /> : null}
            <span id={whyId} className="sr-only">{why}</span>
            {problem ? <span className="text-xs text-[var(--error-ink)]" role="alert">{problem}</span> : null}
        </div>
    );
}

/** In a panel: the sentence written out above the button. */
function PanelCue({ stale, building, problem, disabled, why, run }: CueState) {
    return (
        <div className="flex flex-col items-start gap-1.5" data-code-rebuild-cue="panel">
            {stale ? <p className="text-sm text-[var(--text-primary)]">{why}</p> : null}
            {stale || building ? <RebuildButton building={building} disabled={disabled} why={null} whyId={undefined} onClick={run} /> : null}
            {problem ? <span className="text-xs text-[var(--error-ink)]" role="alert">{problem}</span> : null}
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
    const { building, problem, run } = useRebuild(appId, overview, t('studio_code.rebuild_failed', 'The code was built again but has problems. Open the code to see them.'));
    const stale = needsBuild(overview);
    if (!appId || !declaresCode(definition) || !(stale || building || problem)) return null;
    const state: CueState = {
        stale, building, problem, disabled: building || streamLock, run: () => { void run(); },
        why: t('studio_code.rebuild_needed', 'The data model or the components changed since the code was built. Build the code again before you publish.'),
    };
    return panel ? <PanelCue {...state} /> : <HeaderCue {...state} />;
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
