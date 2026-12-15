import { ChevronDown, Waypoints } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { applyCaseColor, applyPiiGroupColor, caseColorOf, resolvePiiGroupColors } from './edgeColorOps';
import { useCanvasPopover } from './useCanvasPopover';
import { EdgeColourChoices, edgeColourNames } from './EdgeColourMenu';
import { autoCaseColor, PII_GROUP_COLORS, resolveEdgeColor } from './edgeColors';
import type { FlowDefinition } from './types';
import type { EdgeColorMode } from './useEdgeColorMode';
import { useTranslation } from '@/hooks/useTranslation';

/**
 * The "Lines" control — the one discoverable home for connection colours.
 *
 * The hover swatches on a line are quick but invisible until you know them;
 * the rules behind the automatic colours had no surface at all. This panel
 * shows, in one place:
 *
 *   - the lens ("colour lines by"): Off · Branches · PII — ALL selectable,
 *     always. PII without data is not disabled any more; it explains what
 *     will make colours appear instead of silently refusing.
 *   - Branches: every routing rule (each Filter & Route case) with its
 *     current colour — automatic by default, click a swatch to pin one
 *     (writes the same edge.color the hover picker writes).
 *   - PII: the group → colour legend, editable per automation
 *     (definition.piiLineColors, palette keys only).
 *
 * Colour editing is gated on `editable`; the lens works everywhere (it's a
 * per-user view preference).
 */
interface CaseRow {
    stepId: string;
    stepLabel: string;
    caseName: string;
    autoHex: string;
    pinned: string | null | undefined;
}

interface LineColorPanelProps {
    mode: EdgeColorMode;
    onModeChange: (m: EdgeColorMode) => void;
    definition: FlowDefinition | null;
    editable?: boolean;
    hasPiiData?: boolean;
    onDefinitionChange?: ((next: FlowDefinition | null | undefined) => void) | null;
}

export default function LineColorPanel({
    mode,
    onModeChange,
    definition,
    editable = false,
    onDefinitionChange = null,
    hasPiiData = false,
}: LineColorPanelProps) {
    const { t } = useTranslation();
    const { open, setOpen, root, trigger, id } = useCanvasPopover();
    const groups: Record<string, string> = {
        Personal: t('automation_canvas.pii_personal', 'Personal'),
        Contact: t('automation_canvas.pii_contact', 'Contact'),
        Financial: t('automation_canvas.pii_financial', 'Financial'),
        Identity: t('automation_canvas.pii_identity', 'Identity'),
        Digital: t('automation_canvas.pii_digital', 'Digital'),
        Organization: t('automation_canvas.pii_org', 'Organization'),
        'EU / Netherlands': t('automation_canvas.pii_nl', 'EU / Netherlands'),
    };
    const modes: [EdgeColorMode, string][] = [
        ['off', t('automation_library.off', 'Off')],
        ['branches', t('automation_library.branches', 'Branches')],
        ['pii', t('automation_library.pii', 'PII')],
    ];
    const label = t('automations.line_color_panel.line_colour_rules', 'Line colour rules');

    // Every routing rule that gets an automatic colour: switch cases, in
    // declaration order (the order autoCaseColor keys on).
    const caseRows = useMemo(() => {
        const rows: CaseRow[] = [];
        for (const s of (definition?.steps || [])) {
            if (s?.type !== 'switch' || !Array.isArray(s.cases) || !s.cases.length) continue;
            s.cases.forEach((c, i) => {
                if (!c?.name) return;
                rows.push({
                    stepId: s.id,
                    stepLabel: s.label || 'Filter & Route',
                    caseName: c.name,
                    autoHex: autoCaseColor(i),
                    pinned: caseColorOf(definition, s.id, c.name),
                });
            });
        }
        return rows;
    }, [definition]);

    const piiHex = useMemo(() => resolvePiiGroupColors(definition), [definition]);
    const piiOverrides = definition?.piiLineColors || {};
    const canEdit = editable && typeof onDefinitionChange === 'function';

    const pinCase = (row: { stepId: string; caseName: string; }, colorKey: string | null) => {
        if (!canEdit) return;
        onDefinitionChange(applyCaseColor(definition, row.stepId, row.caseName, colorKey));
    };
    const pinPiiGroup = (group: string, colorKey: string | null) => {
        if (!canEdit) return;
        onDefinitionChange(applyPiiGroupColor(definition, group, colorKey));
    };

    return (
        <div ref={root} className="relative nodrag nopan nowheel">
            <button type="button" ref={trigger} title={label} aria-haspopup="dialog" aria-expanded={open}
                aria-controls={open ? id : undefined} onClick={() => setOpen(o => !o)}
                className="inline-flex h-[34px] gap-2 items-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-sm hover:bg-[var(--bg-secondary)] aria-expanded:bg-[var(--bg-secondary)]">
                <Waypoints size={14} />
                <span className="@max-[42rem]/canvas:sr-only">{t('automation_library.lines', 'Lines')}</span>{' '}
                <span className="text-[var(--text-primary)] @max-[42rem]/canvas:sr-only">{modes.find(([m]) => m === mode)?.[1]}</span>
                <ChevronDown size={13} className={open ? 'rotate-180' : ''} />
            </button>
            {open && (
                <div id={id} role="dialog" aria-label={label}
                    className="absolute right-0 top-full z-30 mt-2 w-[352px] max-w-[calc(100cqw-5rem)] max-h-[60vh] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-xl p-3.5 space-y-4 text-xs leading-relaxed">
                    <div role="group" aria-label={t('automations.line_color_panel.colour_lines_by', 'Colour lines by')}>
                        <h3 className="mb-2 text-[13px] font-semibold text-[var(--text-primary)]">
                            {t('automations.line_color_panel.colour_lines_by', 'Colour lines by')}
                        </h3>
                        <div className="flex gap-0.5 p-1 rounded-lg bg-[var(--bg-secondary)]">
                            {modes.map(([m, name]) => (
                                <button key={m} type="button" aria-pressed={mode === m} onClick={() => onModeChange(m)}
                                    className="flex-1 rounded-md py-1 px-2 min-h-8 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] aria-pressed:bg-[var(--bg-card)] aria-pressed:text-[var(--text-primary)] aria-pressed:shadow-sm">
                                    {name}
                                </button>
                            ))}
                        </div>
                    </div>
                    <section>
                        <div className="text-[13px] font-semibold text-[var(--text-primary)] mb-1.5">
                            {t('automations.line_color_panel.branch_colours', 'Branch colours')}
                        </div>
                        {caseRows.length ? (
                            <div className="space-y-1.5">
                                {caseRows.map((row) => (
                                    <SwatchRow
                                        key={`${row.stepId}:${row.caseName}`}
                                        label={row.caseName}
                                        sublabel={row.stepLabel}
                                        currentKey={row.pinned}
                                        autoHex={row.autoHex}
                                        canEdit={canEdit}
                                        onPick={(key) => pinCase(row, key)}
                                    />
                                ))}
                                {canEdit && <p className="text-[var(--text-secondary)]">
                                    {t('automation_canvas.line_branches_help', 'Choose a colour per rule, or leave it on Automatic.')}
                                </p>}
                            </div>
                        ) : (
                            <p className="text-[var(--text-secondary)]">
                                {t('automation_canvas.line_branch_empty', 'Add rules to a Filter & Route step to give each path its own colour.')}
                            </p>
                        )}
                    </section>

                    <section>
                        <div className="text-[13px] font-semibold text-[var(--text-primary)] mb-1.5">
                            {t('automations.line_color_panel.pii_colours', 'PII colours')}
                        </div>
                        {!hasPiiData && (
                            <p className="text-[var(--warning-ink)] bg-[color-mix(in_srgb,var(--warning)_8%,transparent)] rounded-lg p-2 mb-2">
                                {t('automation_canvas.line_pii_empty', 'No PII data yet. Run a test with Privacy Shield applied to automations to see where personal data flows.')}
                            </p>
                        )}
                        <div className="space-y-1.5">
                            {Object.keys(PII_GROUP_COLORS).map((group) => (
                                <SwatchRow
                                    key={group}
                                    label={groups[group] || group}
                                    currentKey={piiOverrides[group] || null}
                                    autoHex={piiHex[group]}
                                    canEdit={canEdit}
                                    onPick={(key) => pinPiiGroup(group, key)}
                                />
                            ))}
                            <p className="text-[var(--text-secondary)]">
                                {t('automations.line_color_panel.lines_take_the_colour_of_the', 'Lines take the colour of the dominant group flowing through them. Counts only — detected values are never stored.')}
                            </p>
                        </div>
                    </section>
                </div>
            )}
        </div>
    );
}

/**
 * One rule row: name + the current colour, expanding to the 8 swatches + an
 * "auto" dot on click. The same palette the hover picker offers — one colour
 * vocabulary everywhere.
 */
interface SwatchRowProps {
    label: string;
    sublabel?: string | null;
    currentKey?: string | null;
    autoHex: string;
    canEdit: boolean;
    onPick: (key: string | null) => void;
}

function SwatchRow({ label, sublabel = null, currentKey, autoHex, canEdit, onPick }: SwatchRowProps) {
    const { t } = useTranslation();
    const [picking, setPicking] = useState(false);
    const currentHex = resolveEdgeColor(currentKey) || autoHex;
    const trigger = useRef<HTMLButtonElement>(null);
    const auto = t('automations.line_color_panel.automatic', 'Automatic');
    const name = currentKey ? edgeColourNames(t)[currentKey] || auto : auto;
    const change = t('automation_canvas.change_rule', 'Change the colour of {name}', { name: label });
    return (
        <div>
            <div className="flex items-center gap-2 min-h-7">
                <svg width="14" height="14" aria-hidden="true" className="shrink-0">
                    <circle cx="7" cy="7" r="6" fill={currentHex} />
                </svg>
                <span className="text-[var(--text-primary)] truncate" title={label}>{label}</span>
                {sublabel && <span className="text-[var(--text-secondary)] truncate" title={sublabel}>· {sublabel}</span>}
                {canEdit ? (
                    <button type="button" ref={trigger} aria-label={`${name} · ${change}`} aria-expanded={picking}
                        onClick={() => setPicking(o => !o)}
                        className="ml-auto shrink-0 inline-flex items-center gap-1 min-h-7 px-2 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]">
                        {name}
                        <ChevronDown size={12} />
                    </button>
                ) : <span className="ml-auto text-[var(--text-secondary)]">{name}</span>}
            </div>
            {picking && canEdit && (
                <div role="group" aria-label={change} className="flex flex-wrap justify-evenly py-1">
                    <EdgeColourChoices rule={label} value={currentKey} onSelect={key => {
                        onPick(key);
                        setPicking(false);
                        trigger.current?.focus({ preventScroll: true });
                    }} />
                </div>
            )}
        </div>
    );
}
