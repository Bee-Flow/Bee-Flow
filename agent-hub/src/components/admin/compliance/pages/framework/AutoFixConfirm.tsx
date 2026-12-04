// The confirm step of a check's automatic fix, inside the check's expansion:
// what the fix does, the agents it touches, then "Apply fix" or "Cancel".
// Nothing is changed until Apply; the expansion's Auto-fix button only opens
// this block (it used to call the fix directly while the row's button asked).

import { Wrench } from 'lucide-react';
import { useEffect, useRef } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface AffectedItem { id?: string; name?: string }

export interface AutoFixCheck {
    evidence?: { missing_disclosure?: AffectedItem[] } | null;
}

export default function AutoFixConfirm({ check, busy = false, onConfirm, onCancel, testId }: {
    check: AutoFixCheck;
    busy?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    testId?: string;
}) {
    const { t } = useTranslation();
    const affected = Array.isArray(check.evidence?.missing_disclosure) ? check.evidence.missing_disclosure : [];
    const title = t('compliance.auto_fix_confirm_title', 'Apply the automatic fix?');
    // The Auto-fix button that opened this block is disabled while it is open,
    // so keyboard focus moves here instead of falling to <body>.
    const applyRef = useRef<HTMLButtonElement>(null);
    useEffect(() => { applyRef.current?.focus(); }, []);
    return (
        <div
            className="flex flex-col gap-2 p-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]"
            role="group"
            aria-label={title}
            data-testid={testId}
        >
            <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</div>
            <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('compliance.auto_fix_confirm_desc', 'This applies the automated remediation for this check to every affected item below. The change is recorded in the evidence log and you can adjust the result afterwards.')}
            </div>
            {affected.length > 0 ? (
                <div>
                    <div className={cx('font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>{t('compliance.auto_fix_affected', 'Affected agents')}</div>
                    <ul className={cx('m-0 pl-4 text-[var(--ui-text-muted)] list-disc', TEXT_SM)}>
                        {affected.map((a, i) => <li key={a.id || a.name || i}>{a.name || a.id}</li>)}
                    </ul>
                </div>
            ) : null}
            <div className="flex items-center gap-2">
                <Button
                    ref={applyRef}
                    variant="primary"
                    size="sm"
                    onClick={onConfirm}
                    disabled={busy}
                    data-testid={testId ? `${testId}-apply` : undefined}
                    className="gap-1.5"
                >
                    <Wrench aria-hidden="true" className={cx('size-4', busy && 'animate-spin')} />
                    {busy ? t('compliance.auto_fixing', 'Applying fix...') : t('compliance.auto_fix_apply', 'Apply fix')}
                </Button>
                <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy} data-testid={testId ? `${testId}-cancel` : undefined}>
                    {t('compliance.auto_fix_cancel', 'Cancel')}
                </Button>
            </div>
        </div>
    );
}
