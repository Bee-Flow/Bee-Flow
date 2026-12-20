import type { OnFocusField } from './focusField.types';
import {
    AppWindow, Plus, Trash2, ChevronUp, ChevronDown, ChevronRight,
    Sparkles, Zap, GitBranch, GitFork, Split, Repeat, Hourglass, OctagonX, Bell,
    Pencil, Clock, Filter, ChevronsDown, Copy, Layers, Sigma, Code, Box, Globe,
    ClipboardList, FileText, FileSignature, ShieldCheck, BookOpen, ScanText, RectangleHorizontal, Presentation, Rows3,
    type LucideIcon,
} from 'lucide-react';
import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import { loopBodyPreview } from './loopBodyPreview';
import { computeLoopBodyGroups } from './upstream';
import { VariablePickerProvider } from './VariablePickerContext';
import { useTranslation } from '../../../../hooks/useTranslation';
import { buildStepFromPayload } from '../DiagramPane';
import AddStepMenu from '../flow/AddStepMenu';
import { FormDensityContext } from '../flow/settings/formDensity';
import SettingsForm from '../flow/SettingsForm';
import type { UpstreamNode, Group, UpstreamDefinition } from './upstream/upstream.types';
import type { BlockCatalogEntry } from '../flow/settings/actionEditors/flowletCallFields';
import type { ActionCatalog } from '../flow/settings/actionEditors/integrationActionFields';
import type { PaletteCatalog } from '../flow/stepPalette.types';
import type { FormDensityValue } from '../flow/settings/formDensity';
import type { ModelTierConfig } from '../../../../hooks/useModelTierSelection';
import type { StepPayload } from '../flow/ribbon/ribbonCategories';

// The nested SettingsForm always renders every section — see the comment at
// its mount. Module-level so the provider value is referentially stable.
const FORCED_ADVANCED: FormDensityValue = { density: 'full', mode: 'advanced', onHiddenSection: null, onShownSection: null };

const TYPE_ICON: Record<string, LucideIcon> = {
    ai_step: Sparkles, integration_action: Zap, condition: GitBranch, switch: Split,
    parallel: GitFork, loop: Repeat, wait: Hourglass, stop_error: OctagonX, return_to_app: AppWindow, notification: Bell,
    set: Pencil, datetime: Clock, filter: Filter, limit: ChevronsDown, dedupe: Copy, flatten: Rows3,
    aggregate: Layers, summarize: Sigma, code: Code, call_layer: Layers, call_block: Box,
    http_request: Globe,
    form_page: ClipboardList,
    approval: ShieldCheck,
    generate_document: FileText,
    fill_document: FileSignature,
    slide: RectangleHorizontal,
    presentation: Presentation,
    knowledge_write: BookOpen,
    data_extraction: ScanText,
};

function rowLabel(step: UpstreamNode) {
    if (step.label) return step.label;
    if (step.type === 'integration_action' && step.tool) return step.tool;
    return String(step.type || 'step').replace(/_/g, ' ');
}

/**
 * A parallel branch uses the same ordered list as a Loop's `body[]`.
 * A Loop runs its steps per item
 * (or per batch, when batchSize>1). Body steps are NOT canvas nodes (execLoop
 * runs them via a synthetic per-iteration sub-DAG, never individually
 * recorded — see engine.js), so this is inspector-only authoring: add /
 * reorder / remove rows, each expandable into its own full SettingsForm
 * (recursive reuse — every field type, including PathField/ConditionBuilder/
 * BindingField pickers, works exactly as it does for a top-level step).
 *
 * Props:
 *   loopStep       — the Loop step (for overRef/itemVar/batchSize context)
 *   onChange(next) — (nextBody: []) => void — replaces the whole body array
 *   outerGroups    — upstream groups OUTSIDE the loop (from the Loop's own
 *                    `groups` prop) — every body step also sees these
 *   previewSample  — the NDV's merged sample root
 *   catalog, modelTiers, rootDefinition, blocksCatalog — forwarded verbatim
 *                    to the nested SettingsForm/computeLoopBodyGroups
 *   onFocusField   — forwarded to nested picker fields
 */
interface LoopBodyEditorProps {
    loopStep: UpstreamNode;
    onChange: (nextBody: UpstreamNode[]) => void;
    outerGroups?: Group[] | null;
    previewSample?: unknown;
    catalog?: (ActionCatalog & PaletteCatalog) | null;
    rootDefinition?: UpstreamDefinition | null;
    blocksCatalog?: BlockCatalogEntry[] | null;
    onFocusField?: OnFocusField | null;
    modelTiers?: Record<string, ModelTierConfig>;
}

export default function LoopBodyEditor({
    loopStep, onChange, outerGroups = [], previewSample = null,
    catalog = null, modelTiers = {}, rootDefinition = null, blocksCatalog = [],
    onFocusField,
}: LoopBodyEditorProps) {
    const { t } = useTranslation();
    const body = Array.isArray(loopStep.body) ? loopStep.body : [];
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [addOpen, setAddOpen] = useState(false);

    // Fresh body for late-firing closures (B7): a nested SettingsForm's
    // unmount FLUSH (autosave debounce) runs with a closure captured before a
    // delete/reorder — an index-based patch against the stale array literally
    // RESURRECTED a just-deleted step (the flush wrote the pre-delete body
    // back). Patching by id against the current ref drops a flush for a
    // deleted id and always lands on the right row after a reorder.
    const bodyRef = useRef(body);
    useLayoutEffect(() => {
        bodyRef.current = body;
    });
    // What the body's steps preview against: the outer root plus this loop's
    // own item (`loop.<itemVar>`), so its fields show data and a Loop inside
    // this one resolves its list through it (loopBodyPreview.ts).
    const bodyPreview = useMemo(
        () => loopStep.type === 'parallel' ? previewSample : loopBodyPreview(loopStep, previewSample),
        [loopStep, previewSample],
    );

    const addStep = (payload: StepPayload) => {
        const scaffold = buildStepFromPayload(payload, { x: 0, y: 0 });
        // Triggers/meta-actions (create_layer → null) can't live in a body.
        // ALWAYS close the menu — a null payload used to leave it hanging
        // open as a dead click (B8).
        if (!scaffold || scaffold.__replaceTrigger || scaffold.__addTrigger) { setAddOpen(false); return; }
        const { position: _position, __replaceTrigger: _t, __addTrigger: _t2, ...step } = scaffold;
        onChange([...bodyRef.current, step]);
        setAddOpen(false);
        setExpandedId(step.id);
    };
    const removeStep = (id: string) => {
        onChange(bodyRef.current.filter((s) => s.id !== id));
        if (expandedId === id) setExpandedId(null);
    };
    const moveStep = (i: number, dir: number) => {
        const cur = bodyRef.current;
        const j = i + dir;
        if (j < 0 || j >= cur.length) return;
        const next = cur.slice();
        [next[i], next[j]] = [next[j], next[i]];
        onChange(next);
    };
    const patchStepById = (id: string) => (patch: Record<string, unknown>) => {
        const cur = Array.isArray(bodyRef.current) ? bodyRef.current : [];
        const idx = cur.findIndex((s) => s.id === id);
        if (idx === -1) return; // step was deleted — drop the stale flush
        const next = cur.slice();
        next[idx] = { ...next[idx], ...patch };
        onChange(next);
    };

    return (
        <div className="space-y-2">
            {body.length === 0 && (
                <div className="text-[11px] text-[var(--text-tertiary)] italic">
                    {loopStep.type === 'parallel'
                        ? t('automation_parallel.branch_empty', 'Add a step to this branch.')
                        : t('automations.loop_body_editor.no_steps_yet_add_at_least', 'No steps yet — add at least one to run per item.')}
                </div>
            )}
            <div className="space-y-1.5">
                {body.map((step, i) => {
                    const Icon = TYPE_ICON[step.type as string] || Box;
                    const expanded = expandedId === step.id;
                    const bodyGroups = computeLoopBodyGroups(loopStep, i, outerGroups, bodyPreview, catalog, rootDefinition);
                    return (
                        <div key={step.id} className="rounded border border-[var(--border-default)] bg-[var(--bg-secondary)]/40 overflow-hidden">
                            <div className="flex items-center gap-1.5 px-2 py-1.5">
                                <button
                                    type="button"
                                    onClick={() => setExpandedId(expanded ? null : step.id)}
                                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                                >
                                    {expanded ? <ChevronDown size={12} className="shrink-0 text-[var(--text-tertiary)]" /> : <ChevronRight size={12} className="shrink-0 text-[var(--text-tertiary)]" />}
                                    <Icon size={13} className="shrink-0 text-[var(--text-secondary)]" />
                                    <span className="truncate text-xs font-medium text-[var(--text-primary)]">{i + 1}. {rowLabel(step)}</span>
                                </button>
                                <button type="button" onClick={() => moveStep(i, -1)} disabled={i === 0} title={t('automations.loop_body_editor.move_up', 'Move up')} aria-label={t('automations.loop_body_editor.move_up', 'Move up')} className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30 disabled:pointer-events-none">
                                    <ChevronUp size={12} />
                                </button>
                                <button type="button" onClick={() => moveStep(i, 1)} disabled={i === body.length - 1} title={t('automations.loop_body_editor.move_down', 'Move down')} aria-label={t('automations.loop_body_editor.move_down', 'Move down')} className="p-1 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30 disabled:pointer-events-none">
                                    <ChevronDown size={12} />
                                </button>
                                <button type="button" onClick={() => removeStep(step.id)} title={t('automations.loop_body_editor.remove_step', 'Remove step')} aria-label={t('automations.loop_body_editor.remove_step', 'Remove step')} className="p-1 rounded text-[var(--text-tertiary)] hover:text-red-500 hover:bg-red-500/10">
                                    <Trash2 size={12} />
                                </button>
                            </div>
                            {expanded && (
                                <div className="border-t border-[var(--border-default)] bg-[var(--bg-primary)]">
                                    <VariablePickerProvider groups={bodyGroups} previewSample={bodyPreview} stepLabelById={new Map(bodyGroups.map(g => [g.id, g.label]))}>
                                        {/* Inner steps are FORCED to All options: they have
                                            no mode toggle of their own, so inheriting
                                            Simple from the outer editor would hide
                                            sections with no way in. */}
                                        <FormDensityContext.Provider value={FORCED_ADVANCED}>
                                        <div className="max-h-[420px] overflow-y-auto">
                                            <SettingsForm
                                                embedded
                                                step={step as UpstreamNode & { type: string }}
                                                modelTiers={modelTiers}
                                                stepIssues={{ errors: [], warnings: [] }}
                                                saving={false}
                                                saveError={null}
                                                onPatch={patchStepById(step.id)}
                                                onFocusField={onFocusField}
                                                previewSample={bodyPreview}
                                                catalog={catalog}
                                                groups={bodyGroups}
                                                rootDefinition={rootDefinition}
                                                blocksCatalog={blocksCatalog}
                                            />
                                        </div>
                                        </FormDensityContext.Provider>
                                    </VariablePickerProvider>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            <button
                type="button"
                onClick={() => setAddOpen((o) => !o)}
                className="flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] px-2 py-1 rounded transition"
            >
                <Plus size={12} /> {t('automations.loop_body_editor.add_step', 'Add step')}
            </button>
            {addOpen && (
                <div className="rounded border border-[var(--border-default)] bg-[var(--bg-primary)] max-h-[320px] flex flex-col">
                    <AddStepMenu
                        scope={{ catalog, layers: [], inLayer: true, canAddLayerOutput: false, isBlockRoot: true, canCreateLayer: false }}
                        onAdd={addStep}
                        autoFocus
                    />
                </div>
            )}
        </div>
    );
}
