// The list a file can be dropped on to import it as a document (useDocumentImport), with the hidden file field its
// "Import" menu item opens, and a line while a file is being read. A place can take dropped files its own way
// instead (`onDropFiles`, with its own words).

import { FileUp, Loader2 } from 'lucide-react';
import { useState, type DragEvent, type ReactNode } from 'react';
import { IMPORT_ACCEPT } from '@/api/documentLibraryApi';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type useDocumentImport from './useDocumentImport';

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

export default function ImportDropArea({ importer, enabled = true, onDropFiles, dropText, children }: {
    importer: ReturnType<typeof useDocumentImport>; enabled?: boolean; onDropFiles?: (files: File[]) => void; dropText?: string; children: ReactNode;
}) {
    const { t } = useTranslation();
    const [over, setOver] = useState(false);
    const { setInput, importing, run, onPicked } = importer;
    if (!enabled) return <>{children}</>;
    return (
        <div className="relative flex min-h-[12rem] flex-col gap-3" data-testid="documents-drop-area"
            onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(true); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
            onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); const files = Array.from(e.dataTransfer.files); if (onDropFiles) onDropFiles(files); else void run(files); }}>
            <input ref={setInput} type="file" multiple accept={IMPORT_ACCEPT} className="hidden" data-testid="documents-import-file" tabIndex={-1}
                aria-label={t('documents_library.import.menu', 'Import a Word or PDF file')} onChange={onPicked} />
            {importing && (
                <p role="status" className={cx('m-0 flex items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />{t('documents_library.import.busy', 'Importing…')}
                </p>
            )}
            {children}
            {over && (
                <div className={cx('pointer-events-none absolute inset-0 z-20 flex items-start justify-center gap-2 pt-24 rounded-[var(--ui-radius-lg)] border-2 border-dashed border-[var(--ui-accent)] bg-[var(--ui-bg-surface)]/90 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    <FileUp className="size-5" aria-hidden="true" />{dropText ?? t('documents_library.import.drop', 'Drop a Word or PDF file to import it')}
                </div>
            )}
        </div>
    );
}
