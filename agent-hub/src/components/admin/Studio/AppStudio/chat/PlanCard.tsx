import { Database, HelpCircle, Layers, Plus, Shield, Trash2, Users } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { IDENTITY, fieldText, labelOf, normalizePlan, renameRow, rowKey, slugKey, tagRow } from './PlanCard.model';
import PlanCardDesign from './PlanCardDesign';
import ApprovalNotice from './ApprovalNotice';
import { containsSource } from './conversationCopy';
import type { PlanObjectRow, PlanRow, PlanList, PlanDraft, PlanCardProps, SectionProps, RowProps, AddRowProps } from './PlanCard.types';

/**
 * App Studio AI builder — the editable PLAN card (Wave 5, plan-first UX).
 *
 * For a big ask the AI proposes a plan artifact instead of building blind; it
 * streams as an `plan` SSE event and lands here as an editable card in the
 * transcript. The user tweaks it (rename / delete / add rows across Screens,
 * Data, Roles, Datasets), answers any open questions in the composer, then
 * hits "Build it" — which approves the EDITED artifact so the AI builds what
 * the user actually confirmed.
 *
 * Props:
 *   pendingPlan { planId, plan }  — the artifact to render/edit (rehydrates
 *                                   from the builder-session snapshot after a
 *                                   mid-approval refresh)
 *   onBuild(editedPlan)           — approve; the pane wraps this into
 *                                   send({ plan:{ planId, action:'approve', plan } })
 *   onDiscuss()                   — focus the composer to talk it over first
 *   disabled                      — a turn is already running
 *
 * The plan artifact is intentionally loose (the model authors it): rows may be
 * bare strings or objects, so every accessor/setter tolerates both and
 * preserves an object's other keys on rename.
 */

/** Check only visible labels, never hidden references such as an action id.
 * Check the incoming proposal once. A user's own edits stay editable. */
function hasSourceLabel(value: unknown): boolean {
    if (Array.isArray(value)) return value.some(hasSourceLabel);
    if (!value || typeof value !== 'object') return containsSource(value);
    const row = value as Record<string, unknown>;
    return ['title', 'summary', 'question', 'text', 'name', 'label', 'purpose', 'fields', 'type', 'moves', 'from', 'to',
        'direction', 'preset', 'font', 'navStyle', 'surface', 'signatureMoves', 'screens', 'tables', 'datasets', 'roles', 'design', 'openQuestions',
    ].some(key => hasSourceLabel(row[key])) || (!row.name && !row.label && containsSource(row.key));
}

export default function PlanCard(props: PlanCardProps) {
    const incoming = props.pendingPlan?.plan;
    const unclear = useMemo(() => hasSourceLabel(incoming), [incoming]);
    if (unclear) return <ApprovalNotice disabled={!!props.disabled} discuss={props.onDiscuss} />;
    return <EditablePlan {...props} />;
}

function EditablePlan({ pendingPlan, onBuild, onDiscuss, disabled = false }: PlanCardProps) {
    const { t } = useTranslation();
    const planId = pendingPlan?.planId ?? null;
    const [draft, setDraft] = useState<PlanDraft>(() => normalizePlan(pendingPlan?.plan));

    // Re-seed when a NEW plan arrives (planId changes) — but keep in-progress
    // edits while the same plan is on screen.
    const [seenPlanId, setSeenPlanId] = useState(planId);
    if (seenPlanId !== planId) {
        setSeenPlanId(planId);
        setDraft(normalizePlan(pendingPlan?.plan));
    }

    const openQuestions = useMemo(
        () => (draft.openQuestions || []).map((q: PlanRow) => (typeof q === 'string' ? q : labelOf(q, 'question', 'text'))).filter(Boolean),
        [draft.openQuestions],
    );

    // ---- generic list ops (immutable) ----------------------------------------
    const updateList = (field: PlanList, next: PlanRow[]) => setDraft((d) => ({ ...d, [field]: next }));
    const renameAt = (field: PlanList, i: number, value: string, key: string) => updateList(field, draft[field].map((row: PlanRow, j: number) => (j === i ? renameRow(row, value, key) : row)));
    /**
     * Rename a TABLE. Its human name is what the bounder keeps, but the row is
     * only kept at all if it has a `key` — so a table the model emitted without
     * one (or a bare string) gets one here rather than disappearing on approval.
     */
    const renameTable = (i: number, value: string) => updateList('tables', draft.tables.map((t, j) => {
        if (j !== i) return t;
        const row: PlanObjectRow = (t && typeof t === 'object') ? t : { fields: [] };
        return { ...row, name: value, key: row.key || slugKey(value) };
    }));
    const removeAt = (field: PlanList, i: number) => updateList(field, draft[field].filter((_, j) => j !== i));
    const addRow = (field: PlanList, row: PlanObjectRow) => updateList(field, [...draft[field], tagRow(row)]);

    // Fields live inside a table row; edit them in place, preserving shape.
    const tableFields = (t: PlanRow): PlanRow[] => (Array.isArray((t as PlanObjectRow)?.fields) ? (t as PlanObjectRow).fields as PlanRow[] : []);
    const setTableFields = (ti: number, fields: PlanRow[]) => updateList('tables', draft.tables.map((t, j) => {
        if (j !== ti) return t;
        return typeof t === 'string' ? { name: t, fields } : { ...t, fields };
    }));

    // A field name is edited as raw text (slugging per keystroke made `due_`
    // snap back to `due` and an emptied box refill with `item_7`) and becomes a
    // key on blur. The ids of boxes still holding raw text are kept here so an
    // approval that arrives before their blur does not send an unslugged key.
    const rawFieldKeys = useRef(new Set<string>());
    const slugged = (row: PlanRow) => renameRow(row, slugKey(labelOf(row, IDENTITY.fields)), IDENTITY.fields);
    const slugFieldAt = (ti: number, fi: number) => {
        const fields = tableFields(draft.tables[ti]);
        rawFieldKeys.current.delete(String(rowKey(fields[fi], fi)));
        setTableFields(ti, fields.map((row, j) => (j === fi ? slugged(row) : row)));
    };
    const withSluggedFieldKeys = (d: PlanDraft): PlanDraft => ({
        ...d,
        tables: d.tables.map((tbl) => (tbl && typeof tbl === 'object' && Array.isArray(tbl.fields)
            ? { ...tbl, fields: (tbl.fields as PlanRow[]).map((row, fi) => (rawFieldKeys.current.has(String(rowKey(row, fi))) ? slugged(row) : row)) }
            : tbl)),
    });

    const build = () => {
        if (disabled) return;
        onBuild?.(withSluggedFieldKeys(draft));
    };

    return (
        <div
            className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3 text-xs"
            data-plan-card=""
        >
            <p className="text-[13px] leading-5 text-[var(--text-secondary)]">{t('studio_conversation.approval', 'Review or edit the plan. I’ll wait for your approval before building.')}</p>
            {/* Title + summary */}
            <div className="flex flex-col gap-1.5">
                <input
                    type="text"
                    value={draft.title}
                    disabled={disabled}
                    onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                    aria-label={t('studio_apps_edit.plan_card.plan_title', 'Plan title')}
                    placeholder={t('studio_apps_edit.plan_card.untitled_plan', 'Untitled plan')}
                    className="w-full bg-transparent text-sm font-semibold outline-none disabled:opacity-60 [color:var(--text-primary)]!"
                />
                {draft.summary ? (
                    <p className="leading-relaxed text-[var(--text-tertiary)]">{draft.summary}</p>
                ) : null}
            </div>

            {/* Open questions — amber prompts to answer in the composer */}
            {openQuestions.length ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2">
                    <div className="mb-1 flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
                        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('studio_apps_edit.plan_card.open_questions', 'A few questions')}
                    </div>
                    <ul className="flex list-disc flex-col gap-0.5 pl-4 text-amber-700/90 dark:text-amber-300/90">
                        {openQuestions.map((q, i) => <li key={i}>{q}</li>)}
                    </ul>
                </div>
            ) : null}

            {/* The look the builder proposes (plan.design); nothing when the plan has none */}
            <PlanCardDesign
                design={draft.design}
                disabled={disabled}
                onDirectionChange={(direction) => setDraft((d) => ({ ...d, design: { ...(d.design && typeof d.design === 'object' ? d.design : {}), direction } }))}
            />

            {/* Screens */}
            <Section icon={Layers} title={t('studio_apps_edit.plan_card.screens', 'Screens')}>
                {draft.screens.map((s: PlanRow, i: number) => (
                    <div key={rowKey(s, i)} className="flex flex-col gap-0.5">
                        <Row
                            value={labelOf(s, 'name', 'title')}
                            placeholder={t('studio_apps_edit.plan_card.screen_name', 'Screen name')}
                            ariaLabel={t('studio_apps_edit.plan_card.screen_name', 'Screen name')}
                            subtitle={labelOf(s, 'purpose')}
                            disabled={disabled}
                            onChange={(v) => renameAt('screens', i, v, 'name')}
                            onRemove={() => removeAt('screens', i)}
                        />
                        <ScreenMoves row={s} />
                    </div>
                ))}
                <AddRow label={t('studio_apps_edit.plan_card.add_screen', 'Add screen')} disabled={disabled} onAdd={(v) => addRow('screens', { name: v })} />
            </Section>

            {/* Data — tables with their fields */}
            <Section icon={Database} title={t('studio_apps_edit.plan_card.data', 'Data')}>
                {draft.tables.map((tbl: PlanRow, ti: number) => (
                    <div key={rowKey(tbl, ti)} className="rounded-lg border p-2 border-[var(--border-default)]">
                        <Row
                            value={labelOf(tbl, 'name', 'key')}
                            placeholder={t('studio_apps_edit.plan_card.table_name', 'Table name')}
                            ariaLabel={t('studio_apps_edit.plan_card.table_name', 'Table name')}
                            subtitle={typeof (tbl as PlanObjectRow)?.seedCount === 'number' ? t('studio_apps_edit.plan_card.sample_rows', '{n} sample rows', { n: (tbl as PlanObjectRow).seedCount }) : ''}
                            disabled={disabled}
                            onChange={(v) => renameTable(ti, v)}
                            onRemove={() => removeAt('tables', ti)}
                        />
                        <div className="mt-1.5 flex flex-col gap-1 pl-2">
                            {tableFields(tbl).map((f, fi) => (
                                <Row
                                    key={rowKey(f, fi)}
                                    value={fieldText(f)}
                                    placeholder={t('studio_apps_edit.plan_card.field', 'Field')}
                                    ariaLabel={t('studio_apps_edit.plan_card.field_name', 'Field name')}
                                    subtitle={labelOf(f, 'type')}
                                    small
                                    disabled={disabled}
                                    onChange={(v) => {
                                        rawFieldKeys.current.add(String(rowKey(f, fi)));
                                        setTableFields(ti, tableFields(tbl).map((row, j) => (j === fi ? renameRow(row, v, IDENTITY.fields) : row)));
                                    }}
                                    onCommit={() => slugFieldAt(ti, fi)}
                                    onRemove={() => setTableFields(ti, tableFields(tbl).filter((_, j) => j !== fi))}
                                />
                            ))}
                            <AddRow
                                label={t('studio_apps_edit.plan_card.add_field', 'Add field')}
                                small
                                disabled={disabled}
                                onAdd={(v) => setTableFields(ti, [...tableFields(tbl), tagRow({ key: slugKey(v), type: 'text' })])}
                            />
                        </div>
                    </div>
                ))}
                <AddRow label={t('studio_apps_edit.plan_card.add_table', 'Add table')} disabled={disabled} onAdd={(v) => addRow('tables', { key: slugKey(v), name: v, fields: [] })} />
            </Section>

            {/* Roles */}
            <Section icon={Shield} title={t('studio_apps_edit.plan_card.roles', 'Roles')}>
                {draft.roles.map((r: PlanRow, i: number) => (
                    <Row
                        key={rowKey(r, i)}
                        value={labelOf(r, 'label', 'key')}
                        placeholder={t('studio_apps_edit.plan_card.role', 'Role')}
                        ariaLabel={t('studio_apps_edit.plan_card.role_name', 'Role name')}
                        disabled={disabled}
                        onChange={(v) => renameAt('roles', i, v, IDENTITY.roles)}
                        onRemove={() => removeAt('roles', i)}
                    />
                ))}
                <AddRow label={t('studio_apps_edit.plan_card.add_role', 'Add role')} disabled={disabled} onAdd={(v) => addRow('roles', { key: slugKey(v), label: v })} />
            </Section>

            {/* Datasets */}
            <Section icon={Users} title={t('studio_apps_edit.plan_card.datasets', 'Datasets')}>
                {draft.datasets.map((ds: PlanRow, i: number) => (
                    <Row
                        key={rowKey(ds, i)}
                        value={labelOf(ds, 'name', 'key')}
                        placeholder={t('studio_apps_edit.plan_card.dataset', 'Dataset')}
                        ariaLabel={t('studio_apps_edit.plan_card.dataset_name', 'Dataset name')}
                        disabled={disabled}
                        onChange={(v) => renameAt('datasets', i, v, 'name')}
                        onRemove={() => removeAt('datasets', i)}
                    />
                ))}
                <AddRow label={t('studio_apps_edit.plan_card.add_dataset', 'Add dataset')} disabled={disabled} onAdd={(v) => addRow('datasets', { name: v })} />
            </Section>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onDiscuss?.()}
                    className="rounded-lg border px-3 py-1.5 text-xs font-medium transition-opacity hover:bg-[var(--bg-tertiary)] disabled:opacity-40 border-[var(--border-default)] text-[var(--text-secondary)]"
                >
                    {t('studio_apps_edit.plan_card.discuss', 'Discuss')}
                </button>
                <button
                    type="button"
                    disabled={disabled}
                    onClick={build}
                    className="min-h-8 rounded-lg bg-[var(--text-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--text-on-ink)] transition-opacity disabled:opacity-40"
                >
                    {t('studio_apps_edit.plan_card.build_it', 'Build it')}
                </button>
            </div>
        </div>
    );
}

/** The regrouping a redesign plan proposes for one existing screen (`moves`), read-only. */
function ScreenMoves({ row }: { row: PlanRow }) {
    const raw = row && typeof row === 'object' ? row.moves : null;
    const moves = (Array.isArray(raw) ? raw : []).filter(
        (m): m is { from: string; to: string } => !!m && typeof m.from === 'string' && typeof m.to === 'string',
    );
    if (!moves.length) return null;
    return (
        <ul className="flex flex-col gap-0.5 pl-3 text-[10px] text-[var(--text-secondary)]" data-plan-moves="">
            {moves.map((m, j) => <li key={j}>{m.from} → {m.to}</li>)}
        </ul>
    );
}

function Section({ icon: Icon, title, children }: SectionProps) {
    return (
        <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
                {Icon ? <Icon className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" /> : null}
                {title}
            </div>
            <div className="flex flex-col gap-1">{children}</div>
        </div>
    );
}

function Row({ value, placeholder, ariaLabel, subtitle, small = false, disabled, onChange, onCommit, onRemove }: RowProps) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-1.5">
            <input
                type="text"
                value={value}
                disabled={disabled}
                placeholder={placeholder}
                aria-label={ariaLabel}
                onChange={(e) => onChange?.(e.target.value)}
                onBlur={onCommit}
                className={`min-w-0 flex-1 rounded border border-[var(--border-default)] bg-transparent px-1.5 text-[var(--text-primary)] outline-none disabled:opacity-60 ${small ? 'py-0.5 text-xs' : 'py-1'}`}
            />
            {subtitle ? (
                <span className="max-w-[42%] text-xs leading-4 text-[var(--text-secondary)]" title={subtitle}>{subtitle}</span>
            ) : null}
            <button
                type="button"
                disabled={disabled}
                onClick={onRemove}
                aria-label={t('studio_apps_edit.plan_card.remove_item', 'Remove {name}', { name: value || placeholder || t('studio_apps_edit.plan_card.row', 'row') })}
                className="shrink-0 rounded p-1 text-red-500 transition-opacity hover:bg-red-500/10 disabled:opacity-40"
            >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
        </div>
    );
}

function AddRow({ label, small = false, disabled, onAdd }: AddRowProps) {
    const [value, setValue] = useState('');
    const submit = () => {
        const v = value.trim();
        if (!v || disabled) return;
        onAdd?.(v);
        setValue('');
    };
    return (
        <div className="flex items-center gap-1.5">
            <input
                type="text"
                value={value}
                disabled={disabled}
                placeholder={label}
                aria-label={label}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
                className={`min-w-0 flex-1 rounded border border-dashed border-[var(--border-default)] bg-transparent px-1.5 text-[var(--text-primary)] outline-none disabled:opacity-60 ${small ? 'py-0.5 text-xs' : 'py-1'}`}
            />
            <button
                type="button"
                disabled={disabled || !value.trim()}
                onClick={submit}
                aria-label={label}
                className="shrink-0 rounded p-1 transition-opacity hover:bg-[var(--bg-tertiary)] disabled:opacity-30 text-[var(--accent-primary)]"
            >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
        </div>
    );
}
