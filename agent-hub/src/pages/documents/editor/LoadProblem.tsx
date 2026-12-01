// A document or notebook that could not be opened: gone (or no longer shared)
// or a failure worth trying again. One screen for every kind.

import { FileQuestion, TriangleAlert } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { useDocumentPlace } from './documentPlace';

export interface LoadProblemProps {
    missing: boolean;
    title: string;
    detail: string;
    onRetry?: () => void;
    onBack?: () => void;
    /** Beside a chat "back" closes the panel. */
    isPanel?: boolean;
    testId?: string;
}

export default function LoadProblem({ missing, title, detail, onRetry, onBack, isPanel = false, testId = 'document-load-problem' }: LoadProblemProps) {
    const { t } = useTranslation();
    const place = useDocumentPlace();
    const Icon = missing ? FileQuestion : TriangleAlert;
    const origin = place === 'project' ? t('documents_editor.problem.back_library', 'Back to the Library') : t('documents.back', 'Back to Documents');
    return (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--ui-bg-surface)] p-6 text-center" data-testid={testId}>
            <span className="grid size-12 place-items-center rounded-full bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]" aria-hidden="true"><Icon className="size-6" /></span>
            <div role={missing ? undefined : 'alert'} className="flex max-w-md flex-col gap-1">
                <h2 className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{title}</h2>
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{detail}</p>
            </div>
            <div className="flex gap-2 pt-1">
                {onBack && <Button size="sm" variant="secondary" onClick={onBack}>{isPanel ? t('documents.close', 'Close') : origin}</Button>}
                {!missing && onRetry && <Button size="sm" variant="primary" onClick={onRetry}>{t('documents.retry', 'Try again')}</Button>}
            </div>
        </div>
    );
}
