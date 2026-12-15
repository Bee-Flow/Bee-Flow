import { useMemo } from 'react';
import { List, Workflow } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { RunStepRecord } from '@/api/queries/automation/runs';
import DiagramPane from '../DiagramPane';
import type { DiagramDefinition, DiagramStep } from '../flow/diagramPaneTypes';
import { HistoryAnnotations, type Annotation } from '../flow/HistoryAnnotations';

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const node = (v: unknown): v is DiagramStep => object(v) && typeof v.id === 'string' && v.id.length > 0;
const nodes = (v: unknown) => v == null || (Array.isArray(v) && v.every(node));

/** A missing or legacy snapshot must not open the editor's empty-draft screen. */
export function hasCanvas(value: unknown): value is DiagramDefinition {
    if (!object(value) || !node(value.trigger) || !nodes(value.steps) || !nodes(value.triggers)) return false;
    return value.edges == null || (Array.isArray(value.edges) && value.edges.every(object));
}

// A pin in a saved draft is not evidence that the step ran. Only actual
// rows (including steps the runner really marked as pinned) light up here.
function withoutSample({ pinnedOutput: _sample, ...step }: DiagramStep) {
    return step;
}

function snapshotOf(definition: DiagramDefinition): DiagramDefinition {
    return {
        ...definition,
        trigger: definition.trigger && withoutSample(definition.trigger),
        triggers: definition.triggers?.map(withoutSample),
        steps: definition.steps?.map(withoutSample),
    };
}

interface CanvasProps {
    definition: DiagramDefinition;
    steps?: RunStepRecord[];
    label: string;
    selection?: string | null;
    marks?: ReadonlyMap<string, Annotation>;
    onSelect?: (stepId: string) => void;
}

export default function HistoryCanvas({ definition, steps, label, selection, marks, onSelect }: CanvasProps) {
    const view = useMemo(() => ({ marks, selection }), [marks, selection]);
    const snapshot = useMemo(() => snapshotOf(definition), [definition]);
    const rows = useMemo(() => steps?.filter(row => !row.parentStepId).map(row => ({
        ...row,
        status: row.status ?? undefined,
        startedAt: row.startedAt ?? undefined,
        finishedAt: row.finishedAt ?? undefined,
    })) ?? [], [steps]);
    return (
        <section aria-label={label} className="w-full h-full min-w-0 overflow-hidden bg-[var(--bg-secondary)]">
            <HistoryAnnotations.Provider value={view}>
                <DiagramPane definition={snapshot} runSteps={rows} editable={false}
                    highlightedStepId={selection} onNodeClick={onSelect} />
            </HistoryAnnotations.Provider>
        </section>
    );
}

interface SwitchProps {
    list: boolean;
    label: string;
    onChange: (list: boolean) => void;
}

export function HistoryViewSwitch({ list, label, onChange }: SwitchProps) {
    const { t } = useTranslation();
    const button = 'inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] aria-pressed:bg-[var(--bg-card)] aria-pressed:text-[var(--text-primary)] aria-pressed:shadow-sm';
    return (
        <div role="group" aria-label={t('automation_history.view', 'View')} className="inline-flex rounded-lg bg-[var(--bg-secondary)] p-0.5">
            <button type="button" aria-pressed={!list} className={button} onClick={() => onChange(false)}>
                <Workflow size={14} aria-hidden />{t('automation_history.canvas', 'Canvas')}
            </button>
            <button type="button" aria-pressed={list} className={button} onClick={() => onChange(true)}>
                <List size={14} aria-hidden />{label}
            </button>
        </div>
    );
}
