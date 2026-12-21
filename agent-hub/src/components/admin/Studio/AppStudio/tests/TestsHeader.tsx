import { Loader2, Play, Plus, Zap } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { useMayDo } from '../collab/buildRights';
import OwnerPart from '../collab/OwnerPart';
import type { TestOutcome, TestsList } from './testsApi';
import { runOwnerOnly, shownStatus } from './testsModel';

/** How many sources, recipes and measures have a confirmed test: one line each, for those the app has. */
function DataCoverage({ coverage }: { coverage: NonNullable<TestsList['coverage']['data']> | undefined }) {
    const { t } = useTranslation();
    if (!coverage) return null;
    const lines = [
        { id: 'sources', count: coverage.sources, text: (c: { covered: number; total: number }) => t('studio_tests.coverage_sources', '{covered} of {total} sources covered by a confirmed test', c) },
        { id: 'recipes', count: coverage.recipes, text: (c: { covered: number; total: number }) => t('studio_tests.coverage_recipes', '{covered} of {total} recipes covered by a confirmed test', c) },
        { id: 'measures', count: coverage.measures, text: (c: { covered: number; total: number }) => t('studio_tests.coverage_measures', '{covered} of {total} measures covered by a confirmed test', c) },
    ].filter((l) => l.count.total > 0);
    return <>{lines.map((l) => <span key={l.id} className="text-xs text-[var(--text-tertiary)]" data-testid={`tests-coverage-${l.id}`}>{l.text(l.count)}</span>)}</>;
}

export function TestsHeader({ data, outcomes, running, disabled, canAdd, onRunAll, onQuick, onNew }: {
    data: TestsList | undefined; outcomes: Record<string, TestOutcome>; running: boolean; disabled: boolean; canAdd: boolean; onRunAll: () => void; onQuick: () => void; onNew: () => void;
}) {
    const { t } = useTranslation();
    const mayRun = useMayDo('tests_run');
    const tests = data?.tests ?? [];
    const passed = tests.filter((x) => shownStatus(x, outcomes) === 'passed').length;
    const ran = tests.filter((x) => shownStatus(x, outcomes) !== 'not_run').length;
    const actions = data?.coverage.actions;
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-default)] px-4 py-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_tests.title', 'Tests')}</h2>
            {running ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]" role="status" data-testid="tests-running">
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    {t('studio_tests.running_all', 'The tests run…')}
                </span>
            ) : (
                <span className="text-xs text-[var(--text-secondary)]" data-testid="tests-summary">
                    {ran || tests.some(x => x.stale) ? t('studio_tests.summary', '{passed} of {total} pass', { passed, total: tests.length }) : t('studio_tests.summary_none_ran', 'Not run yet')}
                </span>
            )}
            {actions?.total ? (
                <span className="text-xs text-[var(--text-tertiary)]" data-testid="tests-coverage">
                    {t('studio_tests.coverage_line', '{covered} of {total} actions covered by a confirmed test', { covered: actions.covered, total: actions.total })}
                </span>
            ) : null}
            <DataCoverage coverage={data?.coverage.data} />
            <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button size="sm" icon={Plus} onClick={onNew} disabled={disabled || !canAdd}>{t('studio_tests.add', 'New test')}</Button>
                {mayRun ? (
                    <>
                        <Button size="sm" icon={Zap} onClick={onQuick} disabled={disabled || running}
                            title={t('studio_tests.quick_hint', 'Run new and changed tests, previous issues and tests affected since the last publication.')}>
                            {t('studio_tests.quick_run', 'Quick check')}
                        </Button>
                        <Button size="sm" variant="primary" icon={Play} onClick={onRunAll} disabled={disabled || running}>{t('studio_tests.run_all', 'Run all')}</Button>
                    </>
                ) : <OwnerPart text={runOwnerOnly(t)} />}
            </div>
        </div>
    );
}
