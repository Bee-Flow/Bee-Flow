// The list a file can be dropped on: the files go to `onDropFiles` (kept in Documents, or in a project), with a line
// over the list while they are dragged over it.

import { FileUp } from 'lucide-react';
import { useState, type DragEvent, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_MD } from '@/ui/cx';

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');

export default function ImportDropArea({ enabled = true, onDropFiles, dropText, children }: {
    enabled?: boolean; onDropFiles: (files: File[]) => void; dropText?: string; children: ReactNode;
}) {
    const { t } = useTranslation();
    const [over, setOver] = useState(false);
    if (!enabled) return <>{children}</>;
    return (
        <div className="relative flex min-h-[12rem] flex-col gap-3" data-testid="documents-drop-area"
            onDragOver={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(true); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
            onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); setOver(false); onDropFiles(Array.from(e.dataTransfer.files)); }}>
            {children}
            {over && (
                <div className={cx('pointer-events-none absolute inset-0 z-20 flex items-start justify-center gap-2 pt-24 rounded-[var(--ui-radius-lg)] border-2 border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)]/90 font-medium text-[var(--ui-text)]', TEXT_MD)}>
                    <FileUp className="size-5" aria-hidden="true" />{dropText ?? t('documents_overview.drop_keep', 'Drop files to keep them in Documents')}
                </div>
            )}
        </div>
    );
}
