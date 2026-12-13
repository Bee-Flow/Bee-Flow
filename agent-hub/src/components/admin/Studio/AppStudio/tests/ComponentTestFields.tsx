/**
 * The form of a component test in the detail panel (TestDetail): which code component it draws
 * (a new test only), a value per prop of that component, and the text it must show. The save writes
 * them into the test (./componentSpec.ts withForm): what the form does not show (mocks, other
 * checks) stays as it is.
 */
import { useId, useState } from 'react';
import { RowsGrid } from './DataTestFields';
import { sampleGrid } from './componentRows';
import useTranslation from '@/hooks/useTranslation';
import TestViewport from './TestViewport';
import JourneyEditor from './JourneyEditor';
import { Checkbox, Select, TextField } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import type { ComponentInfo } from './testsApi';
import type { ComponentForm } from './componentSpec';

const LABEL = 'text-xs font-medium text-[var(--ui-text-muted)]';
const HELP = 'text-xs text-[var(--ui-text-subtle)]';
const AREA = cx(
    'min-h-[6rem] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 py-2 font-mono text-[var(--ui-text)]',
    'disabled:cursor-not-allowed disabled:opacity-50',
    TEXT_XS, FOCUS_RING,
);

/** The code component a new component test draws, by its label. */
export function ComponentField({ value, components, onChange, disabled }: { value: string; components: ComponentInfo[]; onChange: (v: string) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const id = useId();
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{t('studio_tests.field_component', 'Component')}</label>
            <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                {components.map((c) => <option key={c.name} value={c.name}>{c.label}</option>)}
            </Select>
        </div>
    );
}

interface PropFieldProps {
    prop: ComponentInfo['props'][number];
    value: string;
    disabled?: boolean;
    onChange: (v: string) => void;
}

function SampleRows({ label, prop, value, disabled, onChange }: PropFieldProps & { label: string }) {
    const { t } = useTranslation();
    const [raw, setRaw] = useState(false);
    const id = useId();
    const grid = sampleGrid(value, prop.columns ?? [], t('studio_tests.sample_id', 'Row ID'));
    return (
        <div className="flex min-w-0 flex-col gap-1">
            {grid && !raw ? (
                <RowsGrid label={label} columns={grid.columns} rows={grid.cells} disabled={disabled} testId="component-sample-rows"
                    help={t('studio_tests.sample_data', 'Enter fictional rows. These values are used only during this test.')}
                    onChange={cells => onChange(grid.changed(cells))} />
            ) : (
                <>
                    <label htmlFor={id} className={LABEL}>{label}</label>
                    <textarea id={id} className={AREA} rows={4} spellCheck={false} value={value} disabled={disabled}
                        aria-describedby={id + '-help'} onChange={e => onChange(e.target.value)} />
                    <p id={id + '-help'} className={HELP}>{t('studio_tests.component_rows_help', 'A list of rows, as JSON: [{ "name": "…" }].')}</p>
                </>
            )}
            {grid && <button type="button" className={cx(HELP, FOCUS_RING, 'self-start underline underline-offset-2')} onClick={() => setRaw(!raw)}>
                {raw ? t('studio_tests.sample_grid', 'Edit as table') : t('studio_tests.sample_json', 'View JSON')}
            </button>}
        </div>
    );
}

function PropField({ prop, value, disabled, onChange }: PropFieldProps) {
    const { t } = useTranslation();
    const id = useId();
    const label = `${prop.label || prop.name}${prop.required ? ` (${t('studio_tests.component_required', 'required')})` : ''}`;
    if (prop.type === 'binding') return (
        <SampleRows label={label} prop={prop} value={value} onChange={onChange} disabled={disabled} />
    );
    if (prop.type === 'enum' && Array.isArray(prop.values)) {
        return (
            <div className="flex flex-col gap-1">
                <label htmlFor={id} className={LABEL}>{label}</label>
                <Select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
                    <option value="">-</option>
                    {prop.values.map((v) => <option key={String(v)} value={String(v)}>{String(v)}</option>)}
                </Select>
            </div>
        );
    }
    return (
        <div className="flex flex-col gap-1">
            <label htmlFor={id} className={LABEL}>{label}</label>
            <TextField id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        </div>
    );
}

export interface ComponentSpecFieldsProps {
    /** The texts in the boxes (./componentSpec.ts formOf reads them from a spec, withForm writes them back). */
    form: ComponentForm;
    component: ComponentInfo | undefined;
    disabled?: boolean;
    onChange: (form: ComponentForm) => void;
}

function EventFields({ form, component, disabled, onChange }: ComponentSpecFieldsProps) {
    const { t } = useTranslation();
    const events = component?.events ?? [];
    if (!events.length) return null;
    return (
        <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className={LABEL}>{t('studio_tests.component_events', 'Actions to check')}</legend>
            <p className={HELP}>{t('studio_tests.component_simulated', 'Tick the actions the screen should request. Your sample answers stay in this test. No action runs.')}</p>
            {events.map(({ label, name, returns }) => (
                <div key={name} className="flex flex-col gap-1">
                    <label className="flex items-center gap-2 text-sm text-[var(--ui-text)]">
                        <Checkbox checked={form.calls.includes(name)} disabled={disabled} onChange={(e) => {
                            const calls = e.target.checked ? [...form.calls, name] : form.calls.filter(n => n !== name);
                            onChange({ ...form, calls });
                        }} />
                        {label}
                    </label>
                    {returns && <label className={LABEL}>
                        {t('studio_tests.component_reply', 'Sample answer for {label}', { label })}
                        <TextField value={form.replies[name] ?? ''} disabled={disabled}
                            onChange={e => onChange({ ...form, replies: { ...form.replies, [name]: e.target.value } })} />
                    </label>}
                </div>
            ))}
        </fieldset>
    );
}

/** A value per prop and the text it must show; the boxes keep what a person types until the save. */
export function ComponentSpecFields({ form, component, disabled, onChange }: ComponentSpecFieldsProps) {
    const { t } = useTranslation();
    const showsId = useId();
    const props = component?.props ?? [];
    return (
        <div className="flex flex-col gap-3" data-testid="component-test-fields">
            <TestViewport value={form.viewport} disabled={disabled} onChange={viewport => onChange({ ...form, viewport })} />
            <label className="flex items-center gap-2 text-sm text-[var(--ui-text)]">
                <Checkbox checked={form.fits} disabled={disabled} onChange={e => onChange({ ...form, fits: e.target.checked })} />
                {t('studio_tests.component_fits', 'Check that the page fits without horizontal scrolling')}
            </label>
            <p className={LABEL}>{t('studio_tests.component_values', 'Values')}</p>
            {props.length ? props.map((prop) => (
                <PropField key={prop.name} prop={prop} value={form.values[prop.name] ?? ''} disabled={disabled}
                    onChange={(v) => onChange({ ...form, values: { ...form.values, [prop.name]: v } })} />
            )) : <p className={HELP}>{t('studio_tests.component_no_props', 'This component has no props.')}</p>}
            <JourneyEditor steps={form.journey} disabled={disabled} onChange={journey => onChange({ ...form, journey })} />
            <EventFields form={form} component={component} disabled={disabled} onChange={onChange} />
            <div className="flex flex-col gap-1">
                <label htmlFor={showsId} className={LABEL}>{t('studio_tests.component_shows', 'Text it shows')}</label>
                <TextField id={showsId} value={form.shows} disabled={disabled} onChange={(e) => onChange({ ...form, shows: e.target.value })} />
                <p className={HELP}>{t('studio_tests.component_shows_help', 'The test passes when the component shows this text.')}</p>
            </div>
        </div>
    );
}
