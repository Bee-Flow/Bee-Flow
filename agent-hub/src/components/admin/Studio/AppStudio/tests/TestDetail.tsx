/**
 * The detail panel of the Tests view, on the right (ui/Drawer, wide): a new test of an action or of
 * a code component (./ComponentTestDrawer.tsx), or one saved test with its last run. A person writes, runs and confirms a test here without the AI:
 * one primary button (Save for a new test, Run for a saved one; Run saves an edit first), a menu
 * with Remove, and one "Bewerken" button that drafts a request about the test in the chat.
 */
import { Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { errorMessage } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Menu } from '@/ui/Menu';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import type { ActionInfo, ComponentInfo, DataInfo, TestOutcome, TestsApi, TestSummary, TestWrite } from './testsApi';
import { useBaseline, useConfirmTest, useRemoveTest, useSaveTest, useTestDetail } from './testsApi';
import { ActionField, FormError, IntentField, LastRun, NameField } from './TestFields';
import SpecEditor from './SpecForm';
import { testAbout, testErrorText } from './actionWords';
import { askAiText, coverageWord, metaLine, readSpec, runOwnerOnly, specText } from './testsModel';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import { exampleSpec } from './specForm';
import type { RowsApi } from './RowPicker';
import { noticeOfSave, useGuardedClose } from './testDrawerParts';
import { KindField, NewComponentTestDrawer, SavedComponentSpec, type NewTestKind } from './ComponentTestDrawer';
import { NewDataTestDrawer, SavedDataSpec } from './DataTestDrawer';
import { BaselinePanel, NewScreenTestDrawer, SavedScreenSpec } from './ScreenTestDrawer';
import type { PersonaInfo, ScreenInfo } from './screenSpec';
import { DATA_KINDS, type DataKind } from './dataTestForm';

/** The `testId` that opens the panel on a new test. */
export const NEW_TEST = '__new__';

export interface TestDetailProps {
    api: TestsApi;
    appId: string;
    /** The open test, NEW_TEST for a new one, null when the panel is closed. */
    testId: string | null;
    actionIds: string[];
    /** The actions as the form shows them, and the words each is known by (./actionWords.ts). */
    actions: ActionInfo[];
    words: Record<string, string>;
    /** This session's outcome of the open test, when it ran. */
    outcome: TestOutcome | null;
    running: boolean;
    disabled: boolean;
    onRun: (testId: string) => void;
    onClose: () => void;
    /** Opens a run in the view; absent for a builder (the run log is the owner's). */
    onOpenRun?: (runId: string) => void;
    onCreated: (testId: string) => void;
    /** The rows a test can start from (injectable, tests). */
    rows?: RowsApi;
    /** The code components a component test can draw. */
    components?: ComponentInfo[];
    /** The sources, recipes and measures a data test can be about, and the kinds a new test may be of. */
    data?: DataInfo;
    kinds?: NewTestKind[];
    /** The screens a screen test can open, and the personas it can look as. */
    screens?: ScreenInfo[];
    personas?: PersonaInfo[];
}

/** The kinds a new test may be of: the ones the list offers, else what the app has to test. */
function kindsOf(props: TestDetailProps): NewTestKind[] {
    if (props.kinds) return props.kinds;
    return [...(props.actionIds.length ? ['action' as const] : []), ...(props.screens?.length ? ['screen' as const] : []), ...(props.components?.length ? ['component' as const] : [])];
}

/** The form of a new test of `kind`: the drawer of that kind, with the kind choice at its top. */
function NewDrawerOf({ kind, props, kindField }: { kind: NewTestKind; props: TestDetailProps; kindField: ReactNode }) {
    const components = props.components ?? [];
    const screens = props.screens ?? [];
    if (isDataKind(kind)) return <NewDataTestDrawer key={kind} api={props.api} appId={props.appId} data={props.data} initial={kind} disabled={props.disabled} onClose={props.onClose} onCreated={props.onCreated} kindField={kindField} />;
    if (kind === 'component' && components.length) return <NewComponentTestDrawer {...props} components={components} kindField={kindField} />;
    if (kind === 'screen' && screens.length) return <NewScreenTestDrawer {...props} screens={screens} personas={props.personas ?? []} kindField={kindField} />;
    return <NewTestDrawer {...props} kindField={kindField} />;
}

function NewTestDetail(props: TestDetailProps) {
    const kinds = kindsOf(props);
    const [chosen, setKind] = useState<NewTestKind | null>(null);
    // The first kind the app can be tested with, until a person chooses another.
    const kind: NewTestKind = chosen && kinds.includes(chosen) ? chosen : kinds[0] ?? 'action';
    // More than one kind is possible: the choice sits at the top of every form.
    const kindField = kinds.length > 1 ? <KindField value={kind} kinds={kinds} onChange={setKind} disabled={props.disabled} /> : null;
    return <NewDrawerOf kind={kind} props={props} kindField={kindField} />;
}

export default function TestDetail(props: TestDetailProps) {
    if (props.testId === NEW_TEST) return <NewTestDetail {...props} />;
    if (props.testId) return <TestDrawer key={props.testId} {...props} testId={props.testId} />;
    return null;
}

const isDataKind = (kind: string): kind is DataKind => (DATA_KINDS as readonly string[]).includes(kind);

/** What a new test starts from, per action: its example (./specForm.ts exampleSpec). */
function useExample() {
    const { t } = useTranslation();
    return (action: ActionInfo | undefined) => specText(exampleSpec(action, t('studio_tests.example_ai_answer', 'An example answer')));
}

function NewTestDrawer({ api, appId, actionIds, actions, words, disabled, onClose, onCreated, rows, kindField }: TestDetailProps & { kindField?: ReactNode }) {
    const { t } = useTranslation();
    const save = useSaveTest(api, appId);
    const example = useExample();
    const actionOf = (id: string) => actions.find((a) => a.id === id);
    const [form, setForm] = useState(() => ({ actionId: actionIds[0] ?? '', name: '', intent: '', spec: example(actionOf(actionIds[0] ?? '')) }));
    const [error, setError] = useState<string | null>(null);
    const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
    // Another action: its own example, unless the person already changed the test.
    const chooseAction = (id: string) => setForm((f) => ({ ...f, actionId: id, spec: f.spec === example(actionOf(f.actionId)) ? example(actionOf(id)) : f.spec }));
    const submit = () => {
        const read = readSpec(form.spec);
        if ('error' in read) return setError(t('studio_tests.invalid_json', 'This is not valid JSON.'));
        setError(null);
        const intent = form.intent.trim();
        save.mutate({ testId: null, write: { kind: 'action', target: { actionId: form.actionId }, name: form.name.trim(), spec: read.spec, intent: intent || null, ...(intent ? { confirm: true } : {}) } }, {
            onSuccess: (out) => { noticeOfSave(out, t('studio_tests.saved', 'Saved')); onCreated(out.test.id); },
            onError: (e) => setError(testErrorText(e, t, t('studio_tests.save_failed', 'The test could not be saved.'))),
        });
    };
    const ready = !!form.actionId && !!form.name.trim();
    const guard = useGuardedClose(!!form.name.trim() || !!form.intent.trim() || form.spec !== example(actionOf(form.actionId)), onClose);
    return (
        <Drawer
            open
            size="wide"
            onClose={guard.close}
            title={t('studio_tests.add_title', 'A new test of an action')}
            footer={<Button variant="primary" onClick={submit} busy={save.isPending} disabled={disabled || !ready}>{t('studio_tests.save', 'Save')}</Button>}
        >
            <div className="flex flex-col gap-4" data-testid="test-detail-new">
                {kindField}
                <p className="text-xs text-[var(--ui-text-muted)]" data-testid="test-covers">
                    {t('studio_tests.what_a_test_covers', 'A test runs one action of this app in a test copy: from your test data and the values or the row you give it, it checks what the action writes, sends or answers. Rows are written only in the copy and nothing is sent. Screens are not tested here.')}
                </p>
                <ActionField value={form.actionId} actionIds={actionIds} words={words} disabled={disabled} onChange={chooseAction} />
                <NameField value={form.name} disabled={disabled} onChange={(v) => set({ name: v })} />
                <IntentField value={form.intent} disabled={disabled} onChange={(v) => set({ intent: v })} />
                <p className="text-xs text-[var(--ui-text-subtle)]">{t('studio_tests.example_hint', 'The test starts as an example for this action: change the values and the checks to what it must do.')}</p>
                <SpecEditor text={form.spec} action={actionOf(form.actionId)} disabled={disabled} appId={appId} rows={rows} onChange={(v) => set({ spec: v })} />
                <FormError message={error} />
            </div>
            {guard.dialog}
        </Drawer>
    );
}

type SavedTest = TestSummary & { spec: Record<string, unknown> };

/** The kind a save writes: the kind of the test it revises. */
const writeKindOf = (kind: string): TestWrite['kind'] => (kind === 'component' || kind === 'screen' || isDataKind(kind) ? kind : 'action');

/** The edits of a saved test, over what the server holds; Save writes a new revision. */
function useTestDraft(api: TestsApi, appId: string, test: SavedTest | undefined) {
    const { t } = useTranslation();
    const save = useSaveTest(api, appId);
    const confirm = useConfirmTest(api, appId);
    const [draft, setDraft] = useState<{ spec?: string; intent?: string }>({});
    const [error, setError] = useState<string | null>(null);
    const savedSpec = specText(test?.spec);
    const savedIntent = test?.intent ?? '';
    const spec = draft.spec ?? savedSpec;
    const intent = draft.intent ?? savedIntent;
    const fail = (e: unknown, fallback: string) => setError(testErrorText(e, t, fallback));
    const saveEdit = (then?: () => void) => {
        const read = readSpec(spec);
        if (!test) return;
        if ('error' in read) return setError(t('studio_tests.invalid_json', 'This is not valid JSON.'));
        setError(null);
        save.mutate({ testId: test.id, write: { kind: writeKindOf(test.kind), target: test.target, name: test.name, spec: read.spec, intent: intent.trim() || null } }, {
            onSuccess: (out) => { setDraft({}); noticeOfSave(out, t('studio_tests.saved', 'Saved')); then?.(); },
            onError: (e) => fail(e, t('studio_tests.save_failed', 'The test could not be saved.')),
        });
    };
    const confirmIntent = () => {
        if (!test) return;
        confirm.mutate({ testId: test.id, intent: intent.trim() }, {
            onSuccess: () => setDraft((d) => ({ spec: d.spec })),
            onError: (e) => fail(e, t('studio_tests.save_failed', 'The test could not be saved.')),
        });
    };
    return {
        spec, intent, error, saveEdit, confirmIntent,
        dirty: spec !== savedSpec || intent !== savedIntent,
        saving: save.isPending, confirming: confirm.isPending,
        setSpec: (v: string) => setDraft((d) => ({ ...d, spec: v })),
        setIntent: (v: string) => setDraft((d) => ({ ...d, intent: v })),
    };
}

/**
 * Whether the stored test compares with a look, and whether a look it drew waits for approval. The
 * look is read for the test as it is stored: a box ticked in an edit not saved yet has none to read.
 */
function useLookWaiting(api: TestsApi, appId: string, test: (TestSummary & { spec?: Record<string, unknown> }) | null | undefined): { storedBaseline: boolean; lookWaiting: boolean } {
    const storedBaseline = !!test && test.kind === 'screen' && test.spec?.baseline === true;
    const look = useBaseline(api, appId, test?.id ?? null, storedBaseline);
    return { storedBaseline, lookWaiting: storedBaseline && !!look.data && !look.data.approved && !!look.data.proposed };
}

function runWord(test: TestSummary, t: TranslateFn) {
    return test.stale ? t('studio_release.rerun', 'Run again') : t('studio_tests.run', 'Run');
}

function TestDrawer({ api, appId, testId, actions, words, outcome, running, disabled, onRun, onClose, onOpenRun, rows, components, data, screens, personas }: TestDetailProps & { testId: string }) {
    const { t } = useTranslation();
    const q = useTestDetail(api, appId, testId);
    const test = q.data?.test;
    const d = useTestDraft(api, appId, test);
    const about = test ? testAbout(test, words, t) : '';
    const action = actions.find((a) => a.id === test?.target.actionId);
    const run = () => (d.dirty ? d.saveEdit(() => onRun(testId)) : onRun(testId));
    const mayRun = useMayDo('tests_run');
    const guard = useGuardedClose(d.dirty, onClose);
    const { storedBaseline, lookWaiting } = useLookWaiting(api, appId, test);
    const footer = test ? (
        <TestFooter api={api} appId={appId} test={test} about={about} disabled={disabled} onClose={onClose} leave={guard.run}>
            <Button onClick={() => d.saveEdit()} busy={d.saving} disabled={disabled || !d.dirty}>{t('studio_tests.save', 'Save')}</Button>
            {mayRun
                ? <Button variant="primary" icon={Play} onClick={run} busy={running} disabled={disabled || d.saving}>
                    {runWord(test, t)}
                </Button>
                : <OwnerPart text={runOwnerOnly(t)} />}
        </TestFooter>
    ) : undefined;
    return (
        <Drawer open size="wide" onClose={guard.close} title={test?.name ?? t('studio_tests.title', 'Tests')} footer={footer}>
            {test ? (
                <div className="flex flex-col gap-4" data-testid="test-detail">
                    <p className="text-xs text-[var(--ui-text-muted)]">{metaLine(test, t, about)}</p>
                    <LastRun test={test} outcome={outcome} onOpenRun={onOpenRun} lookWaiting={lookWaiting} />
                    <IntentField
                        value={d.intent} onChange={d.setIntent} disabled={disabled}
                        confirmed={test.confirmed && d.intent === (test.intent ?? '')} onConfirm={d.confirmIntent} confirming={d.confirming}
                    />
                    <TestSpecPart test={test} text={d.spec} onChange={d.setSpec} action={action} components={components} data={data} screens={screens} personas={personas} disabled={disabled} appId={appId} rows={rows} />
                    {comparesWithBaseline(test, d.spec) ? <BaselinePanel api={api} appId={appId} testId={test.id} disabled={disabled} saved={storedBaseline} /> : null}
                    <p className="text-xs text-[var(--ui-text-subtle)]">{t('studio_tests.coverage_title', 'Coverage')}: {coverageWord(test.coverage, t)}</p>
                    <FormError message={d.error} />
                </div>
            ) : (
                <p className="text-sm text-[var(--ui-text-muted)]" role={q.isError ? 'alert' : undefined}>
                    {q.isError ? t('studio_tests.load_failed', 'The tests could not be loaded.') : t('studio_tests.loading', 'Loading…')}
                </p>
            )}
            {guard.dialog}
        </Drawer>
    );
}

/** The test itself: the form of its kind over the JSON text the drawer saves. */
function TestSpecPart({ test, text, onChange, action, components, data, screens, personas, disabled, appId, rows }: {
    test: SavedTest; text: string; onChange: (v: string) => void; action: ActionInfo | undefined; components: ComponentInfo[] | undefined; data: DataInfo | undefined;
    screens: ScreenInfo[] | undefined; personas: PersonaInfo[] | undefined; disabled: boolean; appId: string; rows?: RowsApi;
}) {
    if (test.kind === 'screen') return <SavedScreenSpec text={text} onChange={onChange} screenId={String(test.target.screenId ?? '')} screens={screens ?? []} personas={personas ?? []} disabled={disabled} />;
    if (isDataKind(test.kind)) {
        const target = String(test.target.source ?? test.target.table ?? test.target.measure ?? '');
        return <SavedDataSpec kind={test.kind} target={target} text={text} data={data} disabled={disabled} onChange={onChange} />;
    }
    if (test.kind === 'component') return <SavedComponentSpec text={text} onChange={onChange} component={components?.find((c) => c.name === test.target.component)} disabled={disabled} />;
    return <SpecEditor text={text} onChange={onChange} action={action} disabled={disabled} appId={appId} rows={rows} />;
}

/** Whether a saved screen test compares the page with a baseline (the panel with the look is shown then). */
function comparesWithBaseline(test: SavedTest, text: string): boolean {
    const read = readSpec(text);
    return test.kind === 'screen' && !('error' in read) && read.spec.baseline === true;
}

/** The footer of a saved test: "Bewerken" on the left, the menu, then the caller's Save and Run. */
function TestFooter({ api, appId, test, about, disabled, onClose, leave, children }: {
    api: TestsApi; appId: string; test: SavedTest; about: string; disabled: boolean; onClose: () => void;
    /** Runs what leaves the panel, after asking when edits are not saved. */
    leave: (then: () => void) => void; children: ReactNode;
}) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    const remove = useRemoveTest(api, appId);
    const { confirm, confirmDialog } = useConfirm();
    const removeTest = async () => {
        const ok = await confirm({
            title: t('studio_tests.delete_confirm', 'Remove this test and its history?'),
            confirmLabel: t('studio_tests.delete', 'Remove test'),
            cancelLabel: t('common.cancel', 'Cancel'),
            destructive: true,
        });
        if (!ok) return;
        remove.mutate(test.id, {
            onSuccess: () => { toast.success(t('studio_tests.removed', 'The test “{name}” is removed.', { name: test.name })); onClose(); },
            onError: (e) => toast.error(errorMessage(e) || t('studio_tests.save_failed', 'The test could not be saved.')),
        });
    };
    const draftInChat = () => leave(() => {
        askAi(askAiText(test, t, about), { kind: 'test', testId: test.id });
        onClose();
    });
    return (
        <>
            <div className="mr-auto">
                <AskAiButton onClick={draftInChat} disabled={disabled}>{t('studio_tests.ask_ai', 'Edit')}</AskAiButton>
            </div>
            <Menu
                label={t('studio_tests.menu', 'More')}
                disabled={disabled}
                items={[{ id: 'remove', label: t('studio_tests.delete', 'Remove test'), icon: Trash2, danger: true, onSelect: () => { void removeTest(); } }]}
            />
            {children}
            {confirmDialog}
        </>
    );
}
