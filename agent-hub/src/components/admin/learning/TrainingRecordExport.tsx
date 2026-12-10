import { Download, FileText, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { TextField } from '@/ui/fields';
import { downloadTrainingRecord } from './learningTeamApi';

/** A card: a border on the surface, no shadow. */
const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]';

interface TrainingRecordExportProps {
    /** The Learning Center admin view, or the Compliance Center's training page. */
    source: 'learning' | 'compliance';
}

/**
 * The training record (AI literacy, EU AI Act art. 4) as CSV or PDF, for a period: per person the courses
 * finished, their date, quiz score and certificate, plus the assigned courses still open. The same file from
 * both screens (server: learning/trainingRecord.mts). The note under the title says what the record is: evidence
 * for the organisation's own assessment, not a statement that it meets the AI Act.
 */
export default function TrainingRecordExport({ source }: TrainingRecordExportProps) {
    const { t, resolvedLocale } = useTranslation();
    const orgId = useAdminOrgScope();
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [busy, setBusy] = useState<'csv' | 'pdf' | null>(null);
    const [failed, setFailed] = useState(false);

    const download = async (format: 'csv' | 'pdf') => {
        setBusy(format);
        setFailed(false);
        try {
            await downloadTrainingRecord({ source, orgId, format, from, to, locale: resolvedLocale });
        } catch {
            setFailed(true);
        } finally {
            setBusy(null);
        }
    };

    return (
        <section className={cx(CARD, 'p-5')} data-testid="training-record-export">
            <h3 className={cx('m-0 flex items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                <FileText className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                {t('learn_admin.record.title', 'Training record (AI literacy, EU AI Act art. 4)')}
            </h3>
            <p className={cx('mt-1 mb-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('learn_admin.export.intro', 'Who completed which course, when, with which quiz score and certificate, plus the assigned courses that are still open. Leave the dates empty for everything on record.')}
            </p>
            <p className={cx('mt-1 mb-0 text-[var(--ui-text-subtle)]', TEXT_XS)} data-testid="training-record-note">
                {t('learn_admin.export.note', 'This record is evidence for your own assessment of AI literacy. It does not by itself show that your organisation meets the AI Act.')}
            </p>
            <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className={cx('flex flex-col gap-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {t('learn_admin.export.from', 'From')}
                    <TextField type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} data-testid="training-record-from" />
                </label>
                <label className={cx('flex flex-col gap-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {t('learn_admin.export.to', 'To')}
                    <TextField type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} data-testid="training-record-to" />
                </label>
                <Button variant="secondary" disabled={busy !== null} onClick={() => download('csv')} data-testid="training-record-csv">
                    {busy === 'csv' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" strokeWidth={1.75} aria-hidden="true" />}
                    {busy === 'csv' ? t('learn_admin.export.busy', 'Preparing…') : t('learn_admin.export.csv', 'Download CSV')}
                </Button>
                <Button variant="secondary" disabled={busy !== null} onClick={() => download('pdf')} data-testid="training-record-pdf">
                    {busy === 'pdf' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" strokeWidth={1.75} aria-hidden="true" />}
                    {busy === 'pdf' ? t('learn_admin.export.busy', 'Preparing…') : t('learn_admin.export.pdf', 'Download PDF')}
                </Button>
            </div>
            {failed && (
                <p role="alert" className={cx('mt-3 mb-0 text-[var(--ui-danger)]', TEXT_SM)}>
                    {t('learn_admin.export.failed', 'Could not create the training record.')}
                </p>
            )}
        </section>
    );
}
