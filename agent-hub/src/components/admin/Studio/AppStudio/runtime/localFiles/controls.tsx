import { useRef, useState, type ButtonHTMLAttributes } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import useConfirm from '@/components/shared/useConfirm';
import useTranslation from '@/hooks/useTranslation';
import type { FileQueue } from './queue';
import type { FileItem } from './types';
import { failureText } from './messages';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    intent?: 'primary' | 'light' | 'bare';
    hint?: string;
}

const tones = {
    primary: 'bg-[var(--app-accent,var(--app-primary))] text-[var(--app-accent-contrast,white)] hover:brightness-95',
    light: 'border border-[var(--border-default)] bg-[var(--bg-primary)] hover:bg-[var(--bg-secondary)]',
    bare: 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]',
};

export function Control({ className = '', intent = 'light', hint, ...rest }: ButtonProps) {
    return <button type="button" title={hint} aria-label={hint} {...rest}
        className={['inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium',
            'disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1',
            'focus-visible:outline-[var(--app-accent,var(--app-primary))]', tones[intent], className].join(' ')} />;
}

export function DownloadControl({ queue, only, originals = false }: { queue: FileQueue; only?: FileItem; originals?: boolean }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const running = useRef(false);
    const { items, summary } = queue.snapshot();
    function label() {
        if (only) return t('studio_files.download_copy', 'Download copy');
        if (originals) return t('studio_files.download_originals', 'ZIP originals ({count})', { count: summary.count });
        return t('studio_files.download_approved', 'Approved ZIP ({count})', { count: summary.approved });
    }
    async function download() {
        if (running.current) return;
        running.current = true;
        setBusy(true);
        setError('');
        try {
            if (originals) {
                const description = t('studio_files.originals_warning', 'Download original files? These may include private data and have not been redacted.');
                if (!await confirm({ title: label(), description, confirmLabel: label() }) || queue.snapshot().items !== items) return;
            }
            const handle = await queue.produce(async signal => {
                const { buildDownload, localSources } = await import('./archive');
                return buildDownload(localSources(only ? [only] : items, originals), signal, only ? undefined : 'documents.zip');
            });
            const { saveDownload } = await import('./archive');
            saveDownload(queue.take(handle.id));
        } catch (e) { setError(failureText(t, e)); }
        finally { setBusy(false); running.current = false; }
    }

    return <>
        {confirmDialog}
        <Control disabled={busy} onClick={download} intent="primary" data-file-download={originals ? 'originals' : only ? 'copy' : 'archive'}>
            {busy ? <LoaderCircle className="motion-safe:animate-spin" size={15} /> : <Download size={15} />}
            {label()}
        </Control>
        {error && <span className="text-xs text-[var(--error-ink,var(--error))]" role="alert">{error}</span>}
    </>;
}
