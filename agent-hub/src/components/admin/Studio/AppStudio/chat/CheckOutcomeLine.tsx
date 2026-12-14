import { ArrowUpRight, CircleCheck, CircleAlert, FlaskConical } from 'lucide-react';
import { checkOutcome } from '@/hooks/appBuilderStream/checkOutcome';
import useTranslation from '@/hooks/useTranslation';
import { useEditorChrome } from '../editor/EditorChromeContext';

export default function CheckOutcomeLine({ value, disabled }: { value: unknown; disabled: boolean }) {
    const { t } = useTranslation();
    const open = useEditorChrome()?.openTests;
    const run = checkOutcome(value);
    if (!run) return null;
    const pass = run.verdict === 'passed';
    const incomplete = run.verdict === 'infra' || run.verdict === 'not_run';
    const Icon = incomplete || run.changed ? FlaskConical : pass ? CircleCheck : CircleAlert;
    const title = run.scope === 'component'
        ? t('studio_workspace.checked_component', 'Latest component test')
        : t('studio_workspace.checked_selection', 'Tests run by the assistant');
    const status = incomplete
        ? t('studio_workspace.check_incomplete', 'Check incomplete')
        : pass ? t('studio_workspace.check_passed', 'Passed') : t('studio_workspace.check_problem', 'Needs attention');
    return (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-[var(--border-default)] px-2.5 py-2 text-xs">
            <Icon aria-hidden size={15} className={incomplete ? 'text-[var(--text-secondary)]' : pass ? 'text-[var(--ui-success)]' : 'text-[var(--ui-danger)]'} />
            <div className="min-w-0 flex-1">
                <div className="font-medium text-[var(--text-primary)]">{title}</div>
                <div className="mt-0.5 text-[var(--text-secondary)]">
                    {status}
                    {run.summary.total > 1 ? ' · ' + t('studio_workspace.check_numbers', '{passed} of {total} passed', run.summary) : null}
                </div>
                {run.changed ? <p className="mt-1 text-[var(--text-secondary)]">{t('studio_workspace.check_changed', 'The app changed after this check. Run it again.')}</p> : null}
                {open ? (
                    <button type="button" disabled={disabled} onClick={open} className="mt-1.5 inline-flex items-center gap-1 font-medium text-[var(--type-ai)] hover:underline disabled:opacity-50">
                        {t('studio_workspace.review_tests', 'Open tests')} <ArrowUpRight aria-hidden size={13} />
                    </button>
                ) : null}
            </div>
        </div>
    );
}
