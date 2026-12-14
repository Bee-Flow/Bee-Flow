import { useState } from 'react';
import { Download } from 'lucide-react';
import { requestExport } from '@/api/studioReports';
import useTranslation from '@/hooks/useTranslation';
import { useDataContext } from '../DataContext';

/**
 * "Export": a download of what one visual shows, as a CSV or a spreadsheet file. The server makes
 * the file from the very read this visual makes (server/routes/studio/appDataExportView.mts), as the
 * person who asks, so the file holds exactly what they see; this button only sends that read and
 * saves the answer. The menu says what each file holds, and the numbers in it are written in the
 * language the person reads Bee Flow in.
 */

export type ExportFormat = 'csv' | 'xlsx';

/** The read a visual makes, as the export route takes it: a measure query or a matrix. */
type ExportRead = Record<string, unknown>;

interface Props {
    nodeId: string;
    /** The read of the visual, as it stands now (the screen's filters included). */
    read: ExportRead;
    /** The name the file is called after: the visual's title or the app's name. */
    name?: string;
}

/** The file's name: the visual's own name, made safe, with the format's extension. */
function fileNameOf(name: string | undefined, format: ExportFormat): string {
    const base = (name ?? '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    return `${base || 'export'}.${format}`;
}

export default function ExportMenu({ nodeId, read, name }: Props) {
    const { t, locale } = useTranslation();
    const { appId } = useDataContext();
    const [open, setOpen] = useState(false);
    const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');
    const [message, setMessage] = useState('');

    const run = async (format: ExportFormat) => {
        if (!appId) return;
        setState('working');
        setMessage('');
        try {
            const res = await requestExport(appId, {
                read, nodeId, format, locale: locale || undefined, ...(name ? { name } : {}),
                labels: { total: t('studio_reports.matrix.total', 'Total'), subtotal: t('studio_reports.matrix.subtotal', 'Subtotal'), yes: t('studio_reports.rows.yes', 'Yes'), no: t('studio_reports.rows.no', 'No') },
            });
            if (!res.ok) {
                const body = await res.json().catch(() => null) as { error?: string } | null;
                throw new Error(body?.error || t('studio_reports.export.failed', 'The file could not be made.'));
            }
            const url = URL.createObjectURL(await res.blob());
            const a = document.createElement('a');
            a.href = url;
            a.download = fileNameOf(name, format);
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
            setState('idle');
            setOpen(false);
        } catch (err) {
            setState('failed');
            setMessage(err instanceof Error ? err.message : t('studio_reports.export.failed', 'The file could not be made.'));
        }
    };

    return (
        <span className="relative inline-block text-left" data-app-export="">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
                <Download size={13} aria-hidden="true" />
                {t('studio_reports.export.button', 'Export')}
            </button>
            {open ? (
                <div role="menu" className="absolute right-0 z-20 mt-1 w-72 rounded-md border border-[var(--border-default)] bg-[var(--bg-primary)] p-1 text-xs shadow-lg">
                    <button type="button" role="menuitem" disabled={state === 'working'} onClick={() => void run('csv')} className="block w-full rounded px-2 py-1.5 text-left hover:bg-[var(--bg-secondary)]">
                        <span className="block font-medium text-[var(--text-primary)]">{t('studio_reports.export.csv', 'CSV file')}</span>
                        <span className="block text-[var(--text-secondary)]">{t('studio_reports.export.csv_note', 'Text, numbers and dates written as on this screen, in your language. Fields in quotes, UTF-8.')}</span>
                    </button>
                    <button type="button" role="menuitem" disabled={state === 'working'} onClick={() => void run('xlsx')} className="block w-full rounded px-2 py-1.5 text-left hover:bg-[var(--bg-secondary)]">
                        <span className="block font-medium text-[var(--text-primary)]">{t('studio_reports.export.xlsx', 'Spreadsheet file (.xlsx)')}</span>
                        <span className="block text-[var(--text-secondary)]">{t('studio_reports.export.xlsx_note', 'Numbers stay numbers; your spreadsheet program writes them in its own language.')}</span>
                    </button>
                    <p className="px-2 py-1 text-[var(--text-secondary)]" role="status">
                        {state === 'working' ? t('studio_reports.export.working', 'Making the file…') : state === 'failed' ? message : t('studio_reports.export.what', 'The file holds what you may see here, with the filters now on this screen.')}
                    </p>
                </div>
            ) : null}
        </span>
    );
}
