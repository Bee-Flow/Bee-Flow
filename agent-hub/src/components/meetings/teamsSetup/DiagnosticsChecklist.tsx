import { AlertTriangle, CheckCircle2, HelpCircle, MinusCircle, XCircle } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { checkTitle, codeText, fixText, fixerText, overallText, statusText } from './checkText';
import type { CheckStatus, TeamsCheck, TeamsDiagnosticsReport } from './types';

/** Icon and ink per status; the label beside it says the same in words. */
const STATUS_LOOK: Record<CheckStatus, { Icon: typeof CheckCircle2; ink: string }> = {
    pass: { Icon: CheckCircle2, ink: 'text-[var(--ui-success)]' },
    fail: { Icon: XCircle, ink: 'text-[var(--ui-danger)]' },
    warn: { Icon: AlertTriangle, ink: 'text-[var(--ui-warning)]' },
    unknown: { Icon: HelpCircle, ink: 'text-[var(--ui-text-muted)]' },
    skipped: { Icon: MinusCircle, ink: 'text-[var(--ui-text-muted)]' },
};

const lookOf = (status: string) => STATUS_LOOK[status as CheckStatus] ?? STATUS_LOOK.unknown;

const OVERALL_BOX: Record<TeamsDiagnosticsReport['overall'], string> = {
    pass: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    warn: 'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]',
    fail: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
};

function CheckRow({ check }: { check: TeamsCheck }) {
    const { t } = useTranslation();
    const { Icon, ink } = lookOf(check.status);
    const fix = fixText(t, check.remediation);
    const who = fixerText(t, check.fixer);
    return (
        <li className="flex gap-3 bg-[var(--ui-bg-surface)] px-4 py-3" data-check-id={check.id} data-status={check.status}>
            <Icon className={`mt-0.5 size-4 shrink-0 ${ink}`} aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-medium text-[var(--ui-text)]">
                    {checkTitle(t, check.id)}
                    <span className={`ml-2 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] font-semibold ${ink}`}>{statusText(t, check.status)}</span>
                </p>
                <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{codeText(t, check.code, check.params)}</p>
                {fix && <p className="mt-1 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text)]">{fix}</p>}
                {who && (
                    <p className="mt-0.5 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-text-muted)]">
                        <span className="font-medium">{t('teams_setup.ui.who_fixes')}:</span> {who}
                    </p>
                )}
            </div>
        </li>
    );
}

interface DiagnosticsChecklistProps {
    checks: TeamsCheck[];
    /** The report's verdict; left out for a list of checks without one (the org checks). */
    overall?: TeamsDiagnosticsReport['overall'];
    /** ISO time the report ran. */
    ranAt?: string;
}

/**
 * A diagnostics report as a checklist, top to bottom in catalogue order: per check its
 * status, title, result sentence, what to do and who can do it. Checks skipped because an
 * earlier one failed are folded away under one line, so the first real problem stands out.
 */
export default function DiagnosticsChecklist({ checks, overall, ranAt }: DiagnosticsChecklistProps) {
    const { t } = useTranslation();
    const shown = checks.filter((c) => c.status !== 'skipped');
    const skipped = checks.filter((c) => c.status === 'skipped');
    const ranAtMs = ranAt ? Date.parse(ranAt) : NaN;
    return (
        <div className="flex flex-col gap-2">
            {overall && (
                <p role="status" className={`rounded-[var(--ui-radius-lg)] px-4 py-2.5 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-medium ${OVERALL_BOX[overall] ?? OVERALL_BOX.fail}`}>
                    {overallText(t, overall)}
                </p>
            )}
            {shown.length > 0 && (
                <ul className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] divide-y divide-[var(--ui-border)]">
                    {shown.map((check) => <CheckRow key={check.id} check={check} />)}
                </ul>
            )}
            {skipped.length > 0 && (
                <details className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                    <summary className="cursor-pointer px-4 py-2.5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                        {statusText(t, 'skipped')} ({skipped.length})
                    </summary>
                    <ul className="divide-y divide-[var(--ui-border)] border-t border-[var(--ui-border)]">
                        {skipped.map((check) => <CheckRow key={check.id} check={check} />)}
                    </ul>
                </details>
            )}
            {Number.isFinite(ranAtMs) && (
                <p className="text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-text-muted)]">{t('teams_setup.ui.ran_at', { time: new Date(ranAtMs).toLocaleString() })}</p>
            )}
        </div>
    );
}
