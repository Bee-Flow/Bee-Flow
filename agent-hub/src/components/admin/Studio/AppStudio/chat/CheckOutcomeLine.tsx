import { ArrowUpRight, CircleCheck, CircleAlert, FlaskConical } from 'lucide-react';
import { checkOutcome } from '@/hooks/appBuilderStream/checkOutcome';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useEditorChrome } from '../editor/EditorChromeContext';

function CheckContext({ run }: { run: NonNullable<ReturnType<typeof checkOutcome>> }) {
    const { t } = useTranslation();
    let message: string;
    if (run.proposal === 'saved') message = t('studio_visual.check_saved', 'Run tests on the saved version before publishing.');
    else if (run.proposal === 'discarded') message = t('studio_visual.check_discarded', 'These results apply to the discarded proposal. Your saved version is unchanged.');
    else if (run.changed) message = t('studio_workspace.check_changed', 'The app changed after this check. Run it again.');
    else return null;
    return <p className="mt-1 text-[var(--text-secondary)]">{message}</p>;
}

type CheckProps = { value: unknown; disabled: boolean };

/** A current pass fits next to the change list. A stale, provisional or failed
 * check always keeps its explanation and the path back to Tests in view. */
function CurrentPass({ run, disabled }: { run: NonNullable<ReturnType<typeof checkOutcome>>; disabled: boolean }) {
    const { t } = useTranslation();
    const open = useEditorChrome()?.openTests;
    const status = run.scope === 'component'
        ? t('studio_conversation.component_passed', 'Component test passed')
        : run.summary.total > 1
            ? t('studio_workspace.check_numbers', '{passed} of {total} passed', run.summary)
            : t('studio_conversation.passed', 'Test passed');
    const line = <><CircleCheck size={15} aria-hidden className="shrink-0 text-[var(--ui-success)]" />{status}</>;
    const style = 'inline-flex min-h-8 items-center gap-1.5 rounded-md text-xs font-medium text-[var(--text-secondary)]';
    if (!open) return <span className={style}>{line}</span>;
    const label = t('studio_workspace.review_tests', 'Open tests');
    return (
        <button type="button" className={style + ' hover:text-[var(--type-ai)] disabled:opacity-50'} onClick={open} disabled={disabled}
            aria-label={status + ' · ' + label} title={label}>
            {line}<ArrowUpRight size={13} aria-hidden />
        </button>
    );
}

function isIncomplete(run: NonNullable<ReturnType<typeof checkOutcome>>) {
    return run.verdict === 'infra' || run.verdict === 'not_run'
        || (run.verdict === 'passed' && (!run.summary.total || run.summary.passed !== run.summary.total));
}

function checkTitle(run: NonNullable<ReturnType<typeof checkOutcome>>, t: TranslateFn) {
    if (run.proposal) return t('studio_visual.proposal_check', 'Tests on the proposed changes');
    return run.scope === 'component'
        ? t('studio_workspace.checked_component', 'Latest component test')
        : t('studio_workspace.checked_selection', 'Tests run by the assistant');
}

function checkLabel(run: NonNullable<ReturnType<typeof checkOutcome>>, t: TranslateFn) {
    if (run.proposal === 'discarded' && run.verdict === 'passed' && !isIncomplete(run)) {
        return t('studio_conversation.not_applied', 'Changes not applied · {passed}/{total} passed', run.summary);
    }
    const totals = run.summary.total > 1 ? t('studio_workspace.check_numbers', '{passed} of {total} passed', run.summary) : '';
    if (!isIncomplete(run) && run.verdict === 'passed') return totals || t('studio_workspace.check_passed', 'Passed');
    const status = isIncomplete(run)
        ? t('studio_workspace.check_incomplete', 'Check incomplete')
        : t('studio_workspace.check_problem', 'Needs attention');
    return totals ? status + ' · ' + totals : status;
}

export default function CheckOutcomeLine({ value, disabled }: CheckProps) {
    const { t } = useTranslation();
    const openTests = useEditorChrome()?.openTests;
    const run = checkOutcome(value);
    if (!run) return null;
    const open = run.proposal === 'discarded' ? undefined : openTests;
    const pass = run.verdict === 'passed';
    const incomplete = isIncomplete(run);
    if (pass && !incomplete && !run.proposal && !run.changed) return <CurrentPass run={run} disabled={disabled} />;
    const warning = incomplete || pass;
    const Icon = warning ? FlaskConical : CircleAlert;
    const title = checkTitle(run, t);
    const tone = pass && !incomplete && run.proposal === 'saved' ? 'text-[var(--text-secondary)]'
        : warning ? 'text-[var(--ui-warning)]' : 'text-[var(--ui-danger)]';
    return (
        <div className="flex w-full items-start gap-2 py-1 text-xs leading-5" role="status">
            <Icon aria-hidden size={15} className={`mt-0.5 shrink-0 ${tone}`} />
            <div className="min-w-0 flex-1">
                <div className="font-medium text-[var(--text-primary)]">{title}</div>
                <div className="mt-0.5 text-[var(--text-secondary)]">
                    {checkLabel(run, t)}
                </div>
                <CheckContext run={run} />
                {open ? (
                    <button type="button" disabled={disabled} onClick={open} className="inline-flex min-h-8 items-center gap-1 rounded-md font-medium text-[var(--type-ai)] hover:underline disabled:opacity-50">
                        {t('studio_workspace.review_tests', 'Open tests')} <ArrowUpRight aria-hidden size={13} />
                    </button>
                ) : null}
            </div>
        </div>
    );
}
