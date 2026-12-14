/**
 * How the last refresh of each model table with checks ended (server goLive/tableChecks.mts): its own
 * lines beside the tests, in the Tests view and in the check before publication. Checks are not tests:
 * they never change a result or an outcome, and a failed one is said here and nowhere else.
 */
import useTranslation from '@/hooks/useTranslation';
import type { TableCheck } from './testsApi';

export default function TableChecks({ lines }: { lines: TableCheck[] | undefined }) {
    const { t } = useTranslation();
    if (!lines?.length) return null;
    const say = (l: TableCheck): string => {
        const values = { table: l.table, n: l.checks, text: l.text ?? '' };
        if (l.status === 'held') return t('studio_tests.check_held', '“{table}”: the new rows are held back. {text}', values);
        if (l.status === 'warned') return t('studio_tests.check_warned', '“{table}”: a check failed, the new rows took its place. {text}', values);
        return l.status === 'ok' ? t('studio_tests.check_ok', '“{table}”: the last refresh passed its {n} checks', values) : t('studio_tests.check_never_run', '“{table}”: not refreshed yet, its {n} checks have not run', values);
    };
    return (
        <section className="mb-2 flex flex-col gap-1 rounded-md border border-[var(--border-default)] px-3 py-2 text-xs" data-testid="table-checks">
            <p className="font-medium text-[var(--text-primary)]">{t('studio_tests.checks_title', 'Checks of the model tables')}</p>
            <p className="text-[var(--text-tertiary)]">{t('studio_tests.checks_note', 'Checks look at the rows a refresh builds. They are not tests and never change the result.')}</p>
            <ul className="flex flex-col gap-0.5 text-[var(--text-secondary)]">
                {lines.map((l) => <li key={l.name} className="break-words" data-status={l.status}>{say(l)}</li>)}
            </ul>
        </section>
    );
}
