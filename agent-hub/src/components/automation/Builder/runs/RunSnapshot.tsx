import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, X } from 'lucide-react';
import type { RunRowData, RunStepRecord } from '@/api/queries/automation/runs';
import { useTranslation } from '@/hooks/useTranslation';
import type { DiagramDefinition } from '../flow/diagramPaneTypes';
import HistoryCanvas, { hasCanvas, HistoryViewSwitch } from '../history/HistoryCanvas';
import PreviewSummary, { previewCounts } from '../flow/PreviewSummary';
import { isPreview } from './retryPrompt';
import OutputView from '../OutputView';

interface Props {
    run: RunRowData;
    definition: unknown;
    steps: RunStepRecord[];
    timeline: ReactNode;
    children: ReactNode;
    selection: string | null;
    onSelect: (id: string | null) => void;
    onExpand: () => void;
    rerunError: string | null;
}

function SelectedStep({ definition, selection, run, steps, children }: Pick<Props, 'selection' | 'run' | 'steps' | 'children'> & { definition: DiagramDefinition }) {
    const { t } = useTranslation();
    if (steps.some(row => row.stepId === selection)) return children;
    const start = run.rootStepId || definition.trigger?.id;
    const hidden = run.dataHidden || steps.some(row => row.dataHidden);
    if (selection === start && !hidden && run.triggerPayload != null) {
        return (
            <div className="p-4 overflow-auto">
                <h3 className="text-sm font-semibold mb-3">{t('automation_history.start', 'Starting values')}</h3>
                <OutputView value={run.triggerPayload} />
            </div>
        );
    }
    return <p className="p-4 text-[var(--text-secondary)]">{t('automation_history.unrecorded', 'There is no recorded result for this step in this run.')}</p>;
}

function CanvasDetail({ run, definition, steps, selection, onSelect, rerunError, children }: Omit<Props, 'timeline' | 'onExpand' | 'definition'> & { definition: DiagramDefinition }) {
    const { t } = useTranslation();
    const previous = useRef<HTMLElement | null>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLElement>(null);
    const pick = (id: string) => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.hasAttribute('data-step-open')) previous.current = active;
        onSelect(selection === id ? null : id);
    };
    const close = useCallback(() => {
        onSelect(null);
        previous.current?.focus({ preventScroll: true });
    }, [onSelect]);
    useEffect(() => {
        if (selection) closeButton.current?.focus({ preventScroll: true });
    }, [selection]);
    useEffect(() => {
        const element = panel.current;
        if (!element || !selection) return;
        function escape(e: KeyboardEvent) {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            e.stopPropagation();
            close();
        }
        element.addEventListener('keydown', escape);
        return () => element.removeEventListener('keydown', escape);
    }, [selection, close]);
    return (
        <div className="flex-1 min-h-0 relative flex overflow-hidden">
            <div className="flex-1 min-w-0 overflow-y-auto">
                <div className="h-full min-h-[320px]">
                    <HistoryCanvas label={t('automation_history.run_canvas', 'Run canvas')} definition={definition}
                        steps={steps} selection={selection} onSelect={pick} />
                </div>
            </div>
            {selection && (
                <aside aria-label={t('automation_canvas.step_data', 'Step data')}
                    ref={panel}
                    className="absolute inset-y-0 right-0 z-10 w-full @[660px]/rundetail:static @[660px]/rundetail:w-[clamp(310px,38%,420px)] flex flex-col min-w-0 bg-[var(--bg-card)] border-l border-[var(--border-default)] overflow-y-auto custom-scrollbar">
                    <button ref={closeButton} type="button" onClick={close}
                        className="shrink-0 flex items-center justify-between gap-2 px-4 py-2.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border-b border-[var(--border-default)]">
                        {t('automation_history.close_step', 'Close step details')}<X size={15} aria-hidden />
                    </button>
                    {rerunError && <p role="alert" className="px-4 pt-3 text-[var(--error-ink)]">{rerunError}</p>}
                    <SelectedStep {...{ definition, selection, run, steps }}>{children}</SelectedStep>
                </aside>
            )}
        </div>
    );
}

/** The graph is the overview. The chronological list stays available for troubleshooting and older runs. */
export default function RunSnapshot({ timeline, onExpand, ...props }: Props) {
    const { t } = useTranslation();
    const [list, setList] = useState(false);
    const definition = hasCanvas(props.definition) ? props.definition : null;
    const counts = isPreview(props.run) && !props.run.dataHidden ? previewCounts(props.steps) : null;
    return (
        <>
            {definition ? (
                <div className="flex items-center justify-between flex-wrap gap-2 px-4 py-2 border-b border-[var(--border-default)] bg-[var(--bg-card)]">
                    <HistoryViewSwitch list={list} label={t('automation_history.steps', 'Steps')} onChange={setList} />
                    {counts && <PreviewSummary counts={counts} />}
                    {!list && <button type="button" onClick={onExpand}
                        className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]">
                        <Maximize2 size={14} aria-hidden />{t('automation_history.expand', 'Expand canvas')}
                    </button>}
                </div>
            ) : <p className="px-4 py-2 text-[var(--text-secondary)]">
                {t('automation_history.no_canvas', 'The original canvas is unavailable. These are the recorded steps.')}
            </p>}
            {definition && !list ? <CanvasDetail {...props} definition={definition} /> : (
                <div className="flex-1 min-h-0 grid grid-cols-1 @[670px]/rundetail:grid-cols-[clamp(240px,32%,320px)_minmax(0,1fr)] overflow-y-auto @[670px]/rundetail:overflow-visible">
                    {timeline}
                    {props.children}
                </div>
            )}
        </>
    );
}
