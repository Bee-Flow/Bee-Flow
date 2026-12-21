import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/fields';
import { FormError, LastRun } from './TestFields';
import { TestHistory } from './TestHistory';
import type { TestOutcome, TestRevision, TestSummary, TestsApi } from './testsApi';
import { coverageWord, metaLine } from './testsModel';

interface Props {
    currentRevision: number;
    revisions: TestRevision[];
    preview: TestRevision | null;
    disabled: boolean;
    dirty: boolean;
    saving: boolean;
    onPreview: (revision: TestRevision | null) => void;
    onSaveAsNew: () => void;
}

/** Previewing a saved version is read-only; only the separate button writes it as a new version. */
export function TestRevisions({ currentRevision, revisions, preview, disabled, dirty, saving, onPreview, onSaveAsNew }: Props) {
    const { t, locale } = useTranslation();
    const earlier = revisions.filter((item) => item.revision < currentRevision);
    if (!earlier.length) return null;
    return (
        <section className="flex flex-col gap-2 rounded-md border border-[var(--ui-border)] p-3" data-testid="test-revisions">
            <label className="flex flex-col gap-1 text-xs text-[var(--ui-text-muted)]">
                {t('studio_tests.revisions_title', 'Earlier versions of this test')}
                <Select
                    aria-label={t('studio_tests.revisions_title', 'Earlier versions of this test')}
                    value={preview ? String(preview.revision) : ''}
                    disabled={disabled || dirty || saving}
                    onChange={(event) => onPreview(earlier.find((item) => String(item.revision) === event.target.value) ?? null)}
                >
                    <option value="">{t('studio_tests.revisions_choose', 'Choose a version to preview')}</option>
                    {earlier.map((item) => (
                        <option key={item.revision} value={item.revision}>
                            {t('studio_tests.revisions_option', 'Version {revision}{date}', {
                                revision: item.revision,
                                date: item.createdAt ? ` · ${new Date(item.createdAt).toLocaleString(locale)}` : '',
                            })}
                        </option>
                    ))}
                </Select>
            </label>
            {dirty && <p className="text-xs text-[var(--ui-text-muted)]">{t('studio_tests.revisions_unsaved', 'Save or discard your changes before previewing an earlier version.')}</p>}
            {preview && (
                <div className="flex flex-wrap items-center gap-2">
                    <p className="mr-auto text-xs text-[var(--ui-text-muted)]">
                        {t('studio_tests.revisions_previewing', 'Previewing version {revision}. The current test has not changed.', { revision: preview.revision })}
                    </p>
                    <Button size="sm" disabled={disabled || saving} onClick={() => onPreview(null)}>
                        {t('studio_tests.revisions_discard', 'Discard preview')}
                    </Button>
                    <Button size="sm" variant="primary" busy={saving} disabled={disabled || saving} onClick={onSaveAsNew}>
                        {t('studio_tests.revisions_save', 'Save as a new version')}
                    </Button>
                </div>
            )}
        </section>
    );
}

export function SavedTestRevisionSection({ api, appId, test, revisions, about, outcome, onOpenRun, lookWaiting, preview, disabled, dirty, saving, onPreview, onSaveAsNew, conflict, reset, loadError, error, children }: {
    api: TestsApi; appId: string; test: TestSummary & { spec: Record<string, unknown> }; revisions: TestRevision[]; about: string;
    outcome: TestOutcome | null; onOpenRun?: (runId: string, outcome?: TestOutcome) => void; lookWaiting?: boolean; preview: TestRevision | null;
    disabled: boolean; dirty: boolean; saving: boolean; onPreview: (revision: TestRevision | null) => void; onSaveAsNew: () => void;
    conflict: boolean; reset: () => void; loadError: boolean; error: string | null; children: ReactNode;
}) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-4" data-testid="test-detail">
            <p className="text-xs text-[var(--ui-text-muted)]">{metaLine(test, t, about)}</p>
            <LastRun test={test} outcome={outcome} onOpenRun={onOpenRun} lookWaiting={lookWaiting} />
            <TestHistory api={api} appId={appId} testId={test.id} onOpenRun={onOpenRun} />
            <TestRevisions currentRevision={test.revision} revisions={revisions} preview={preview} disabled={disabled} dirty={dirty} saving={saving} onPreview={onPreview} onSaveAsNew={onSaveAsNew} />
            {conflict && <div role="alert" className="flex flex-col items-start gap-2 text-sm text-[var(--ui-danger)]">
                {t('studio_tests.test_changed', 'This test changed. Review the current version before trying again.')}
                <Button size="sm" onClick={reset}>{t('studio_tests.discard_reload', 'Discard my edits and load the saved test')}</Button>
            </div>}
            {loadError && <FormError message={t('studio_tests.load_failed', 'The tests could not be loaded.')} />}
            {children}
            <p className="text-xs text-[var(--ui-text-subtle)]">{t('studio_tests.coverage_title', 'Coverage')}: {coverageWord(test.coverage, t)}</p>
            <FormError message={error} />
        </div>
    );
}
