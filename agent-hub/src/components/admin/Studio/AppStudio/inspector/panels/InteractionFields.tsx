import { RepeatableList, inputCls } from '@/components/admin/product-website/fields';
import FormField from '@/components/shared/FormField';
import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition, AppNode } from '../appDefinition';
import { nodeLabel } from '../nodeLabel';
import { SelectField } from './kit';

/**
 * What a visual of a report does on a click, in plain words (spec: chart `interactions`, `drill`,
 * `drillTarget`; stat `drillTarget`):
 *   - which other visuals of the screen follow a click on a bar (all of them, unless left out)
 *   - the levels a person can drill through (year, month, day)
 *   - the screen a click opens, carrying the filters.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

interface Interaction { target?: string; mode?: string }
interface DrillLevelItem { date?: string; level?: string; path?: string }

/** Every node of the screen that holds `nodeId`, other than that node, and which read measures. */
function otherVisuals(definition: AppDefinition, nodeId: string): AppNode[] {
    const screens = screensOf(definition);
    const out: AppNode[] = [];
    const walk = (list: unknown, bucket: AppNode[]) => {
        for (const n of Array.isArray(list) ? list : []) {
            if (!isObj(n)) continue;
            bucket.push(n as AppNode);
            walk(n.children, bucket);
        }
    };
    for (const screen of screens) {
        const all: AppNode[] = [];
        for (const section of Array.isArray(screen.sections) ? screen.sections as unknown[] : []) if (isObj(section)) walk(section.children, all);
        if (!all.some((n) => n.id === nodeId)) continue;
        for (const n of all) {
            const props = (n.props ?? {}) as Obj;
            if (n.id !== nodeId && Object.values(props).some((v) => isObj(v) && v.kind === 'measures')) out.push(n);
        }
    }
    return out;
}

const SELECT = inputCls;

/** The screens of the definition as plain objects. */
const screensOf = (definition: AppDefinition): Obj[] => (Array.isArray(definition.screens) ? definition.screens : []).filter(isObj);

/** The screens a click can open (not the one the visual is on). */
function ScreenField({ definition, nodeId, value, onChange, disabled }: { definition: AppDefinition; nodeId: string; value: string | null | undefined; onChange: (v: string | null) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const screens = screensOf(definition).filter((s) => typeof s.id === 'string');
    const own = screens.find((s) => (Array.isArray(s.sections) ? s.sections as unknown[] : []).some((sec) => JSON.stringify(sec).includes(`"id":"${nodeId}"`)));
    const choices = screens.filter((s) => s.id !== own?.id);
    return (
        <SelectField
            label={t('studio_reports.inspector.open_screen', 'A click opens this screen')}
            hint={t('studio_reports.inspector.open_screen_hint', 'The screen starts with the filters of this one and the bar that was clicked.')}
            value={value ?? ''}
            onChange={(v) => onChange(v || null)}
            options={[{ value: '', label: t('studio_reports.inspector.no_screen', 'No screen') }, ...choices.map((s) => ({ value: String(s.id), label: String(s.name || s.id) }))]}
            disabled={disabled}
            ariaLabel={t('studio_reports.inspector.open_screen', 'A click opens this screen')}
        />
    );
}

/** The stat tile: only the screen a click opens. */
export function TileInteractionFields({ node, definition, patch, disabled }: { node: AppNode; definition: AppDefinition; patch: (p: Record<string, unknown>) => void; disabled: boolean }) {
    const props = (node.props ?? {}) as Obj;
    return <ScreenField definition={definition} nodeId={node.id} value={props.drillTarget as string | null | undefined} onChange={(v) => patch({ drillTarget: v })} disabled={disabled} />;
}

/** The chart: what a click does to the others, the drill levels, the screen a click opens. */
export function ChartInteractionFields({ node, definition, patch, disabled }: { node: AppNode; definition: AppDefinition; patch: (p: Record<string, unknown>) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const props = (node.props ?? {}) as Obj;
    const interactions = (Array.isArray(props.interactions) ? props.interactions : []) as Interaction[];
    const levels = (Array.isArray(props.drill) ? props.drill : []) as DrillLevelItem[];
    const others = otherVisuals(definition, node.id);
    const leftOut = (id: string) => interactions.some((i) => i.target === id && i.mode === 'none');
    const setFollow = (id: string, follows: boolean) => {
        const rest = interactions.filter((i) => i.target !== id);
        patch({ interactions: follows ? rest : [...rest, { target: id, mode: 'none' }] });
    };
    return (
        <div className="flex flex-col gap-4" data-testid="chart-interactions">
            {others.length ? (
                <FormField label={t('studio_reports.inspector.follow', 'Visuals that follow a click on this chart')} hint={t('studio_reports.inspector.follow_hint', 'A click on a bar filters every visual of the screen that can follow it. Switch one off to leave it out.')}>
                    <ul className="flex flex-col gap-1">
                        {others.map((n) => (
                            <li key={n.id}>
                                <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                                    <input type="checkbox" disabled={disabled} checked={!leftOut(n.id)} onChange={(e) => setFollow(n.id, e.target.checked)} />
                                    <span className="truncate">{nodeLabel(n, t)}</span>
                                </label>
                            </li>
                        ))}
                    </ul>
                </FormField>
            ) : null}
            <fieldset disabled={disabled} className="min-w-0">
                <RepeatableList
                    label={t('studio_reports.inspector.drill', 'Drill levels')}
                    items={levels}
                    onChange={(drill) => patch({ drill })}
                    makeNew={() => ({ date: '', level: 'year' })}
                    addLabel={t('studio_reports.inspector.add_level', 'Add a level')}
                    itemLabel={(l) => (l.date ? `${l.date} · ${l.level}` : l.path || '')}
                    renderItem={(level, update) => (
                        <div className="flex flex-col gap-2">
                            <input type="text" className={SELECT} value={level.date ?? level.path ?? ''} placeholder={t('studio_reports.inspector.level_field', 'Field, such as ordered_on or customer.region')} aria-label={t('studio_reports.inspector.level_field_label', 'Field of this level')} spellCheck={false}
                                onChange={(e) => update(level.path !== undefined ? { path: e.target.value } : { date: e.target.value, level: level.level ?? 'year' })} />
                            {level.path === undefined ? (
                                <select className={SELECT} value={level.level ?? 'year'} aria-label={t('studio_reports.inspector.level_period', 'Period of this level')} onChange={(e) => update({ date: level.date ?? '', level: e.target.value })}>
                                    {['year', 'quarter', 'month', 'day'].map((l) => <option key={l} value={l}>{t(`studio_reports.level.${l}`, l)}</option>)}
                                </select>
                            ) : null}
                            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                                <input type="checkbox" checked={level.path !== undefined} onChange={(e) => update(e.target.checked ? { path: level.date ?? '' } : { date: level.path ?? '', level: 'year' })} />
                                {t('studio_reports.inspector.level_not_date', 'This level is not a date')}
                            </label>
                        </div>
                    )}
                />
                <p className="mt-1 text-xs text-[var(--text-muted)]">{t('studio_reports.inspector.drill_hint', 'The chart starts on the first level; a click on a bar opens the next one, with a way back. At least two levels.')}</p>
            </fieldset>
            <ScreenField definition={definition} nodeId={node.id} value={props.drillTarget as string | null | undefined} onChange={(v) => patch({ drillTarget: v })} disabled={disabled} />
        </div>
    );
}
