/**
 * The component tests of the Tests view (server appStudio/appTests/kinds/component.mts): the
 * choice between a test of an action and a test of a code component, the drawer of a new component
 * test, and the form of a saved one inside the test's own drawer (TestDetail.tsx).
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import SegmentedControl from '@/components/shared/SegmentedControl';
import FormField from '@/components/shared/FormField';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { hasVisualComponents } from '../editor/visualIdentity';
import { Select } from '@/ui/fields';
import { kindWord } from './testSelection';
import type { ComponentInfo, DataInfo, TestsApi, TestsList, TestWrite } from './testsApi';
import type { PersonaInfo, ScreenInfo } from './screenSpec';
import { dataKindsOf } from './dataTestForm';
import { useSaveTest } from './testsApi';
import { FormError, IntentField, NameField } from './TestFields';
import { ComponentField, ComponentSpecFields } from './ComponentTestFields';
import { formOf, withForm, type ComponentForm } from './componentSpec';
import { testErrorText } from './actionWords';
import { readSpec, specText } from './testsModel';
import { noticeOfSave, useGuardedClose } from './testDrawerParts';

export type NewTestKind = TestWrite['kind'];

function scenarioKinds(targets: TestsList['scenarios']): NewTestKind[] {
    const kinds: NewTestKind[] = [];
    if (targets?.triggers.length) kinds.push('trigger');
    if (targets?.tables.length) kinds.push('access');
    if (targets?.public.screenIds.length || targets?.public.actionIds.length) kinds.push('public');
    return kinds;
}

/** What a new test can be about (code components, screens, the personas that look at them, the data side), the kinds on offer, and whether one can be made at all. */
export function whatCanBeTested(list: Partial<TestsList> | undefined, actionIds: string[]): { components: ComponentInfo[]; screens: ScreenInfo[]; personas: PersonaInfo[]; data: DataInfo | undefined; kinds: NewTestKind[]; canAdd: boolean } {
    const components = list?.components ?? [];
    const screens = list?.screens ?? [];
    const kinds: NewTestKind[] = [...(actionIds.length ? ['action' as const] : []), ...(screens.length ? ['screen' as const] : []), ...(components.length ? ['component' as const] : []), ...dataKindsOf(list?.data), ...scenarioKinds(list?.scenarios)];
    return { components, screens, personas: list?.personas ?? [], data: list?.data, kinds, canAdd: kinds.length > 0 };
}

/** The kind of a new test, offered when the app can be tested in more than one way. */
export function KindField({ value, kinds, onChange, disabled }: { value: NewTestKind; kinds: NewTestKind[]; onChange: (v: NewTestKind) => void; disabled?: boolean }) {
    const { t } = useTranslation();
    const visual = hasVisualComponents(useOptionalAppEditor()?.definition);
    const label = (k: NewTestKind) => k === 'component' && visual ? t('app_studio.shell.component', 'Component') : kindWord(k, t);
    if (kinds.length > 3) {
        return (
            <label className="flex flex-col gap-1 text-xs text-[var(--ui-text-muted)]">
                {t('studio_tests.kind_choice', 'Kind of test')}
                <Select value={value} onChange={e => onChange(e.target.value as NewTestKind)} disabled={disabled}>
                    {kinds.map(k => <option key={k} value={k}>{label(k)}</option>)}
                </Select>
            </label>
        );
    }
    return (
        <FormField label={t('studio_tests.kind_choice', 'Kind of test')}>
            <SegmentedControl
                value={value}
                onChange={(v: string) => onChange(kinds.find((k) => k === v) ?? 'action')}
                options={kinds.map(k => ({ value: k, label: label(k) }))}
                size="sm"
                disabled={disabled}
                ariaLabel={t('studio_tests.kind_choice', 'Kind of test')}
            />
        </FormField>
    );
}

/** The error of a box that holds no value of its prop's type, in the person's words. */
function useWrite() {
    const { t } = useTranslation();
    return (spec: Record<string, unknown>, component: ComponentInfo | undefined, form: ComponentForm): { spec: Record<string, unknown> } | { error: string } => {
        const out = withForm(spec, component, form);
        if ('missing' in out) return { error: t('studio_tests.journey_incomplete', 'Every step needs the part of the screen it acts on (or the text it waits for).') };
        return 'badProp' in out ? { error: t('studio_tests.component_value_invalid', 'The value of "{prop}" is not valid.', { prop: out.badProp }) } : out;
    };
}

interface NewProps {
    api: TestsApi; appId: string; components: ComponentInfo[]; disabled: boolean;
    onClose: () => void; onCreated: (testId: string) => void;
    /** The kind choice above the form (when the app also has actions). */
    kindField?: ReactNode;
}

function changedForm(form: ComponentForm) {
    return form.fits || !!form.shows || Object.values(form.values).some(Boolean) || !!form.journey.length
        || !!form.calls.length || Object.values(form.replies).some(Boolean) || form.viewport !== 'desktop';
}

export function NewComponentTestDrawer({ api, appId, components, disabled, onClose, onCreated, kindField }: NewProps) {
    const { t } = useTranslation();
    const visual = hasVisualComponents(useOptionalAppEditor()?.definition);
    const save = useSaveTest(api, appId);
    const write = useWrite();
    const [component, setComponent] = useState(components[0]?.name ?? '');
    const [name, setName] = useState('');
    const [intent, setIntent] = useState('');
    const [form, setForm] = useState<ComponentForm>(() => formOf({}));
    const [error, setError] = useState<string | null>(null);
    const info = components.find((c) => c.name === component);
    const submit = () => {
        const out = write({}, info, form);
        if ('error' in out) return setError(out.error);
        setError(null);
        const said = intent.trim();
        save.mutate({ testId: null, write: { kind: 'component', target: { component }, name: name.trim(), spec: out.spec, intent: said || null, ...(said ? { confirm: true } : {}) } }, {
            onSuccess: (saved) => { noticeOfSave(saved, t('studio_tests.saved', 'Saved')); onCreated(saved.test.id); },
            onError: (e) => setError(testErrorText(e, t, t('studio_tests.save_failed', 'The test could not be saved.'))),
        });
    };
    const guard = useGuardedClose(!!name.trim() || !!intent.trim() || changedForm(form), onClose);
    return (
        <Drawer
            open
            size="wide"
            onClose={guard.close}
            title={visual ? t('studio_component_ui.test', 'Test a component') : t('studio_tests.add_title_component', 'A new test of a code component')}
            footer={<Button variant="primary" onClick={submit} busy={save.isPending} disabled={disabled || !component || !name.trim()}>{t('studio_tests.save', 'Save')}</Button>}
        >
            <div className="flex flex-col gap-4" data-testid="test-detail-new-component">
                {kindField}
                <p className="text-xs text-[var(--ui-text-muted)]">
                    {visual ? t('studio_component_ui.test_help', 'Check the component with sample values. The test uses your sample answers and leaves the app’s data unchanged.')
                        : t('studio_tests.what_a_component_test_covers', 'A component test draws one code component on its own, with the values you give it. Nothing is read from the app and nothing is sent: whatever the component asks for gets the answers of the test.')}
                </p>
                <ComponentField value={component} components={components} disabled={disabled} onChange={(v) => { setComponent(v); setForm({ ...formOf({}), shows: form.shows, viewport: form.viewport }); }} />
                <NameField value={name} disabled={disabled} onChange={setName} />
                <IntentField value={intent} disabled={disabled} onChange={setIntent} />
                <ComponentSpecFields form={form} component={info} disabled={disabled} onChange={setForm} />
                <FormError message={error} />
            </div>
            {guard.dialog}
        </Drawer>
    );
}

/**
 * The form of a saved component test, over the test's JSON text (`text`, the draft the drawer
 * saves): the boxes keep what a person types, and a change that reads as values is written into
 * the text at once.
 */
export function SavedComponentSpec({ text, component, disabled, onChange, onInvalid }: { text: string; component: ComponentInfo | undefined; disabled?: boolean; onChange: (text: string) => void; onInvalid?: () => void }) {
    const write = useWrite();
    // The form belongs to one saved revision. Keep its extra checks while an input is temporarily empty.
    const [spec] = useState(() => {
        const read = readSpec(text);
        return 'error' in read ? {} : read.spec;
    });
    const [form, setForm] = useState<ComponentForm>(() => formOf(spec));
    const [error, setError] = useState<string | null>(null);
    const change = (next: ComponentForm) => {
        setForm(next);
        const out = write(spec, component, next);
        if ('error' in out) {
            onInvalid?.();
            return setError(out.error);
        }
        setError(null);
        onChange(specText(out.spec));
    };
    return (
        <>
            <ComponentSpecFields form={form} component={component} disabled={disabled} onChange={change} />
            <FormError message={error} />
        </>
    );
}
