import { Play, RotateCcw, X } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { FilterTabs } from '@/ui/FilterTabs';
import { IconButton } from '@/ui/IconButton';
import { SearchField, Select } from '@/ui/fields';
import { useMayDo } from '../collab/buildRights';
import type { TestRunRequest, TestsRun } from './testsApi';
import type { TestFilter, TestGroup, TestSelection } from './testSelection';
import { allTests, kindWord } from './testSelection';

interface FilterProps {
    filters: TestFilter;
    selection: TestSelection;
    onChange: (filters: TestFilter) => void;
    onRun: (request: TestRunRequest) => void;
    disabled: boolean;
}

export function TestFilters({ filters, selection, onChange, onRun, disabled }: FilterProps) {
    const { t } = useTranslation();
    const mayRun = useMayDo('tests_run');
    const { counts, kinds, request, filtered, visible } = selection;
    const options = [
        { id: 'all', label: t('studio_tests.filter_all', 'All'), count: counts.all },
        { id: 'issues', label: t('studio_tests.filter_issues', 'Needs attention'), count: counts.issues,
            title: t('studio_tests.issues_hint', 'Last failed, broken or interrupted tests, including earlier results after a change.') },
        { id: 'not_run', label: t('studio_tests.filter_not_run', 'Not run yet'), count: counts.not_run,
            title: t('studio_tests.not_run_hint', 'Tests without a result for the current version.') },
        { id: 'passed', label: t('studio_tests.status_passed', 'Passed'), count: counts.passed },
    ] as const;
    const retry = filters.group === 'issues';
    return (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ui-border)] px-4 py-2">
            <FilterTabs<TestGroup> options={options} value={filters.group} onChange={group => onChange({ ...filters, group })} label={t('studio_tests.filter_status', 'Filter by result')} />
            <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
                <SearchField label={t('studio_tests.search', 'Find tests')} value={filters.query} wrapperClassName="w-44 max-w-full grow" onChange={query => onChange({ ...filters, query })} />
                {kinds.length > 1 || filters.kind ? (
                    <Select aria-label={t('studio_tests.filter_kind', 'Test type')} wrapperClassName="max-w-full" value={filters.kind} onChange={e => onChange({ ...filters, kind: e.target.value })}>
                        <option value="">{t('studio_tests.all_kinds', 'All types')}</option>
                        {kinds.map(kind => <option key={kind} value={kind}>{kindWord(kind, t)}</option>)}
                    </Select>
                ) : null}
                {filtered ? <IconButton icon={X} size="sm" label={t('studio_tests.clear_filters', 'Clear filters')} onClick={() => onChange(allTests)} /> : null}
                {mayRun && request ? (
                    <Button size="sm" icon={retry ? RotateCcw : Play} onClick={() => onRun(request)} disabled={disabled}>
                        {retry ? t('studio_tests.retry_selection', 'Retry ({count})', { count: visible.length }) : t('studio_tests.run_selection', 'Run selection ({count})', { count: visible.length })}
                    </Button>
                ) : null}
            </div>
            {mayRun && filtered && visible.length > 0 && !request ? (
                <p className="w-full text-xs text-[var(--ui-text-muted)]">{t('studio_tests.narrow_selection', 'Narrow your search to 50 tests or fewer to run these exact matches.')}</p>
            ) : null}
        </div>
    );
}

function resultCounts(summary: TestsRun['summary'], t: TranslateFn) {
    const parts = [];
    parts.push(t('studio_tests.count_passed', '{n} passed', { n: summary.passed }));
    if (summary.failed) parts.push(t('studio_tests.count_failed', '{n} failed', { n: summary.failed }));
    if (summary.error) parts.push(t('studio_tests.count_error', '{n} with errors', { n: summary.error }));
    if (summary.infra) parts.push(t('studio_tests.count_infra', '{n} interrupted', { n: summary.infra }));
    if (summary.notRun) parts.push(t('studio_tests.count_skipped', '{n} skipped', { n: summary.notRun }));
    return parts;
}

export function RoundNotice({ round, onDismiss, onIssues }: { round: TestsRun; onDismiss: () => void; onIssues: () => void }) {
    const { t } = useTranslation();
    const { selection, summary } = round;
    const parts = [];
    if (!summary.total) {
        const text = selection?.mode === 'fast'
            ? t('studio_tests.fast_empty', 'No tests needed a quick check. Use Run all to check the entire app.')
            : t('studio_tests.run_empty', 'No tests ran.');
        return <Banner message={text} onDismiss={onDismiss} />;
    }
    const fast = selection?.mode === 'fast';
    const issues = summary.failed + summary.error + summary.infra;
    const counts = { selected: summary.total, total: selection?.total ?? summary.total };
    if (fast) parts.push(t('studio_tests.fast_result', 'Quick check · {selected} of {total} tests', counts));
    else if (selection?.mode === 'filtered') parts.push(t('studio_tests.selection_result', 'Selection · {selected} of {total} tests', counts));
    else parts.push(t('studio_tests.full_result', 'All tests'));
    parts.push(...resultCounts(summary, t));
    const tone = issues || summary.notRun ? 'warning' : 'success';
    const action = issues ? <Button size="sm" onClick={onIssues}>{t('studio_tests.show_issues', 'Show issues')}</Button> : undefined;
    return <Banner tone={tone} message={parts.join(' · ')} onDismiss={onDismiss} action={action} />;
}
