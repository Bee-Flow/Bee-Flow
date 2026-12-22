/**
 * The screen tests of the Tests view (server appStudio/appTests/kinds/screen.mts): the drawer of a
 * new screen test, the form of a saved one inside the test's own drawer (TestDetail.tsx), and the
 * look of the screen a person approves (the baseline, with what changed). The form writes into the
 * test (./screenSpec.ts); what it does not show (mocked answers, rows the test gives itself, other
 * checks) stays as it is.
 */
import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import TestViewport from './TestViewport';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Checkbox, Select, TextField } from '@/ui/fields';
import type { TestsApi } from './testsApi';
import { useBaseline, useBaselineAnswer, useSaveTest } from './testsApi';
import { FormError, IntentField, NameField } from './TestFields';
import JourneyEditor from './JourneyEditor';
import SnapshotDiff, { readableWords } from './SnapshotDiff';
import { screenFormOf, withScreenForm } from './screenSpec';
import type { PersonaInfo, ScreenForm, ScreenInfo } from './screenSpec';
import { testErrorText } from './actionWords';
import { readSpec, specText } from './testsModel';
import { noticeOfSave, useGuardedClose } from './testDrawerParts';

const LABEL = 'text-xs font-medium text-[var(--ui-text-muted)]';
const HELP = 'text-xs text-[var(--ui-text-subtle)]';

function useWrite() {
    const { t } = useTranslation();
    return (spec: Record<string, unknown>, form: ScreenForm): { spec: Record<string, unknown> } | { error: string } => {
        const out = withScreenForm(spec, form);
        if (!('missing' in out)) return out;
        return { error: out.missing === 'journey'
            ? t('studio_tests.journey_incomplete', 'Every step needs the part of the screen it acts on (or the text it waits for).')
            : t('studio_tests.screen_needs_check', 'Say what the page must show, or compare it with an approved look.') };
    };
}

/** The fields of a screen test over its form: who looks, how big, the steps, what must show, and the two comparisons. */
function ScreenSpecFields({ form, screens, personas, disabled, withScreen, visitor, onChange }: {
    visitor?: boolean;
    form: ScreenForm; screens: ScreenInfo[]; personas: PersonaInfo[]; disabled?: boolean; withScreen?: boolean; onChange: (form: ScreenForm) => void;
}) {
    const { t } = useTranslation();
    const ids = { screen: useId(), as: useId(), shows: useId(), reach: useId(), baseline: useId() };
    const nodes = screens.find((s) => s.id === form.screenId)?.nodes ?? [];
    return (
        <div className="flex flex-col gap-3" data-testid="screen-test-fields">
            {withScreen ? (
                <div className="flex flex-col gap-1">
                    <label htmlFor={ids.screen} className={LABEL}>{t('studio_tests.field_screen', 'Screen')}</label>
                    <Select id={ids.screen} value={form.screenId} disabled={disabled} onChange={(e) => onChange({ ...form, screenId: e.target.value, journey: [] })}>
                        {screens.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                </div>
            ) : null}
            {visitor ? <p className={HELP}>{t('studio_tests.visitor_help', 'Run as an anonymous visitor in the test copy with only public permissions.')}</p> : (
                <div className="flex flex-col gap-1">
                    <label htmlFor={ids.as} className={LABEL}>{t('studio_tests.field_persona', 'Looks at it as')}</label>
                    <Select id={ids.as} value={form.as} disabled={disabled} onChange={(e) => onChange({ ...form, as: e.target.value })}>
                        <option value="">{t('studio_tests.persona_default', 'The first person of the test data with a role')}</option>
                        {personas.map((who) => <option key={who.key} value={`persona:${who.key}`}>{who.label}{who.role ? ` (${who.role})` : ''}</option>)}
                    </Select>
                </div>
            )}
            <TestViewport value={form.viewport} disabled={disabled} onChange={(viewport) => onChange({ ...form, viewport })} />
            <JourneyEditor steps={form.journey} nodes={nodes} disabled={disabled} onChange={(journey) => onChange({ ...form, journey })} />
            <div className="flex flex-col gap-1">
                <label htmlFor={ids.shows} className={LABEL}>{t('studio_tests.screen_shows', 'Text the page must show')}</label>
                <TextField id={ids.shows} value={form.shows} disabled={disabled} onChange={(e) => onChange({ ...form, shows: e.target.value })} />
                <p className={HELP}>{t('studio_tests.screen_shows_help', 'After the steps, the page is read like a person reads it. The test passes when this text is there.')}</p>
            </div>
            <label htmlFor={ids.baseline} className="flex items-center gap-2 text-xs text-[var(--ui-text)]">
                <Checkbox id={ids.baseline} checked={form.baseline} disabled={disabled} onChange={(e) => onChange({ ...form, baseline: e.target.checked })} />
                {t('studio_tests.screen_check_baseline', 'Compare the page with a look a person approved')}
            </label>
            {!visitor && (
                <label htmlFor={ids.reach} className="flex items-center gap-2 text-xs text-[var(--ui-text)]">
                    <Checkbox id={ids.reach} checked={form.reach} disabled={disabled} onChange={(e) => onChange({ ...form, reach: e.target.checked })} />
                    {t('studio_tests.screen_check_reach', 'Check the buttons this person sees against what its role may do')}
                </label>
            )}
        </div>
    );
}

interface NewProps {
    api: TestsApi; appId: string; screens: ScreenInfo[]; personas: PersonaInfo[]; disabled: boolean;
    onClose: () => void; onCreated: (testId: string) => void;
    /** The kind choice above the form (when the app can be tested in more than one way). */
    kindField?: ReactNode;
    visitor?: boolean;
}

export function NewScreenTestDrawer({ api, appId, screens, personas, disabled, onClose, onCreated, kindField, visitor }: NewProps) {
    const { t } = useTranslation();
    const save = useSaveTest(api, appId);
    const write = useWrite();
    const [name, setName] = useState('');
    const [intent, setIntent] = useState('');
    const [form, setForm] = useState<ScreenForm>({ screenId: screens[0]?.id ?? '', as: '', viewport: 'desktop', journey: [], shows: '', reach: false, baseline: false });
    const [error, setError] = useState<string | null>(null);
    const submit = () => {
        const out = write({}, form);
        if ('error' in out) return setError(out.error);
        setError(null);
        const said = intent.trim();
        save.mutate({ testId: null, write: { kind: visitor ? 'public' : 'screen', target: { screenId: form.screenId }, name: name.trim(), spec: out.spec, intent: said || null, ...(said ? { confirm: true } : {}) } }, {
            onSuccess: (saved) => { noticeOfSave(saved, t('studio_tests.saved', 'Saved')); onCreated(saved.test.id); },
            onError: (e) => setError(testErrorText(e, t, t('studio_tests.save_failed', 'The test could not be saved.'))),
        });
    };
    const guard = useGuardedClose(!!name.trim() || !!intent.trim() || !!form.shows || form.journey.length > 0, onClose);
    return (
        <Drawer
            open
            size="wide"
            onClose={guard.close}
            title={visitor ? t('studio_tests.add_public', 'New visitor test') : t('studio_tests.add_title_screen', 'A new test of a screen')}
            footer={<Button variant="primary" onClick={submit} busy={save.isPending} disabled={disabled || !form.screenId || !name.trim()}>{t('studio_tests.save', 'Save')}</Button>}
        >
            <div className="flex flex-col gap-4" data-testid="test-detail-new-screen">
                {kindField}
                {!visitor && <p className="text-xs text-[var(--ui-text-muted)]">
                    {t('studio_tests.what_a_screen_test_covers', 'A screen test opens one screen in a test copy of the app, as a person with a role, follows the steps you give and reads what the page shows. Nothing of your real data is read and nothing is sent.')}
                </p>}
                <NameField value={name} disabled={disabled} onChange={setName} />
                <IntentField value={intent} disabled={disabled} onChange={setIntent} />
                <ScreenSpecFields visitor={visitor} form={form} screens={screens} personas={personas} disabled={disabled} withScreen onChange={setForm} />
                <FormError message={error} />
            </div>
            {guard.dialog}
        </Drawer>
    );
}

/**
 * The form of a saved screen test, over the test's JSON text (the draft the drawer saves): a change
 * that reads as a form is written into the text at once.
 */
export function SavedScreenSpec({ text, screenId, screens, personas, disabled, visitor, onChange, onInvalid }: {
    visitor?: boolean;
    text: string; screenId: string; screens: ScreenInfo[]; personas: PersonaInfo[]; disabled?: boolean; onChange: (text: string) => void; onInvalid?: () => void;
}) {
    const write = useWrite();
    // The form belongs to one saved revision. Keep its extra checks while an input is temporarily empty.
    const [spec] = useState(() => {
        const read = readSpec(text);
        return 'error' in read ? {} : read.spec;
    });
    const [form, setForm] = useState<ScreenForm>(() => screenFormOf(screenId, spec));
    const [error, setError] = useState<string | null>(null);
    const change = (next: ScreenForm) => {
        setForm(next);
        const out = write(spec, next);
        if ('error' in out) {
            onInvalid?.();
            return setError(out.error);
        }
        setError(null);
        onChange(specText(out.spec));
    };
    return (
        <>
            <ScreenSpecFields visitor={visitor} form={form} screens={screens} personas={personas} disabled={disabled} onChange={change} />
            <FormError message={error} />
        </>
    );
}

/** A look nobody approved yet: the words the screen shows, and the page as text for whoever wants it. */
function FirstLook({ snapshot }: { snapshot: string }) {
    const { t } = useTranslation();
    const words = readableWords(snapshot);
    return (
        <div className="flex flex-col gap-2" data-testid="baseline-first-look">
            <p className="text-xs text-[var(--ui-text-muted)]">{t('studio_tests.look_words', 'The screen shows these words:')}</p>
            <ul className="max-h-[16rem] list-disc overflow-auto pl-5 text-xs text-[var(--ui-text)]">
                {words.slice(0, 60).map((w, i) => <li key={i} className="break-words">{w}</li>)}
            </ul>
            <details className="text-xs">
                <summary className="cursor-pointer text-[var(--ui-text-muted)]">{t('studio_tests.look_details', 'Show the whole page as text')}</summary>
                <pre className="mt-1 max-h-[24rem] overflow-auto whitespace-pre-wrap break-words rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] p-2 text-[11px]">{snapshot}</pre>
            </details>
        </div>
    );
}

/** Where the look of a screen test stands when nothing waits for approval: loading, not saved, unreadable, none, or the approved one. */
function BaselineState({ loading, error, saved, data }: { loading: boolean; error: unknown; saved: boolean; data: ReturnType<typeof useBaseline>['data'] }) {
    const { t } = useTranslation();
    if (loading) return <p className={HELP}>{t('studio_tests.loading', 'Loading…')}</p>;
    if (!saved) return <p className={HELP}>{t('studio_tests.baseline_after_save', 'Save the test and run it: the look it draws waits here for your approval.')}</p>;
    if (error) return <p className="text-xs text-[var(--ui-danger)]" role="alert">{testErrorText(error, t, t('studio_tests.baseline_load_failed', 'The look of this screen could not be read.'))}</p>;
    if (!data || data.proposed) return null;
    return data.approved
        ? <p className={HELP} data-testid="baseline-same">{t('studio_tests.baseline_current', 'The screen looks like its approved look (version {n}).', { n: data.revision })}</p>
        : <p className={HELP}>{t('studio_tests.baseline_none', 'No look is approved yet. Run the test: the look it draws waits here for your approval.')}</p>;
}

/**
 * The look of the screen of a test that compares with a baseline: what a person approved, what is
 * new, and what changed between them. Only a person approves; an assistant can only propose.
 */
export function BaselinePanel({ api, appId, testId, disabled, saved = true }: {
    api: TestsApi; appId: string; testId: string; disabled: boolean;
    /** The stored test compares with a look; false while the box is only ticked in an edit not saved yet. */
    saved?: boolean;
}) {
    const { t } = useTranslation();
    const q = useBaseline(api, appId, testId, saved);
    const { approve, drop } = useBaselineAnswer(api, appId, testId);
    const { confirm, confirmDialog } = useConfirm();
    const data = q.data;
    const answer = async () => {
        if (!data?.proposed) return;
        const ok = await confirm({
            title: t('studio_tests.baseline_confirm_title', 'Approve this look?'),
            description: t('studio_tests.baseline_confirm_body', 'From now on a test of this screen fails when the screen looks different from this.'),
            confirmLabel: t('studio_tests.baseline_approve', 'Approve the new look'),
            cancelLabel: t('common.cancel', 'Cancel'),
        });
        if (!ok) return;
        approve.mutate(data.revision, {
            onSuccess: () => toast.success(t('studio_tests.baseline_approved', 'The look is approved.')),
            onError: (e) => toast.error(testErrorText(e, t, t('studio_tests.save_failed', 'The test could not be saved.'))),
        });
    };
    return (
        <section className="flex flex-col gap-2 rounded-md border border-[var(--border-default)] px-3 py-2" data-testid="baseline-panel">
            <p className="text-xs font-medium text-[var(--text-primary)]">{t('studio_tests.baseline_title', 'Look of the screen')}</p>
            <BaselineState loading={q.isLoading} error={saved && q.isError ? q.error : null} saved={saved} data={data} />
            {data?.proposed ? (
                <>
                    <p className="text-xs text-[var(--ui-text)]">
                        {data.approved ? t('studio_tests.baseline_new', 'The screen looks different from its approved look. Here is what changed:') : t('studio_tests.baseline_first', 'This is how the screen looks now. Approve it to make it the look the test keeps.')}
                    </p>
                    {data.platformOnly ? <p className={HELP} data-testid="baseline-platform">{t('studio_tests.baseline_platform', 'The difference comes from a new version of Bee Flow, not from your app. It never makes a test fail.')}</p> : null}
                    {data.approved ? <SnapshotDiff before={data.approved.snapshot} after={data.proposed.snapshot} /> : <FirstLook snapshot={data.proposed.snapshot} />}
                    <div className="flex gap-2">
                        <Button size="sm" variant="primary" onClick={() => void answer()} busy={approve.isPending} disabled={disabled}>{t('studio_tests.baseline_approve', 'Approve the new look')}</Button>
                        <Button size="sm" onClick={() => drop.mutate()} busy={drop.isPending} disabled={disabled}>{t('studio_tests.baseline_discard', 'Discard the new look')}</Button>
                    </div>
                </>
            ) : null}
            {confirmDialog}
        </section>
    );
}
