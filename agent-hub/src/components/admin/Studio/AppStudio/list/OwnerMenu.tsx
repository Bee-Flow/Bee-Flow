import { Download, FolderOpen, Loader2, MoreVertical, Pencil, Trash2, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { StudioApp } from './types';
import useTranslation from '@/hooks/useTranslation';
import IconButton from '@/components/shared/IconButton';
import toast from '@/components/shared/Toast';
import { errorBodyRecord, messageOf } from '@/utils/caughtError';
import { studioAppsApi } from '../studioAppsApi';
import { saveJsonFile } from './importExport';

// ── Owner kebab menu ────────────────────────────────────────────────

interface OwnerMenuProps {
    app: StudioApp;
    onOpen: () => void;
    onRename: () => void;
    onDelete: () => void;
}

function OwnerMenu({ app, onOpen, onRename, onDelete }: OwnerMenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [exporting, setExporting] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return undefined;
        const onDocMouseDown = (e: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', onDocMouseDown);
        return () => document.removeEventListener('mousedown', onDocMouseDown);
    }, [open]);

    const downloadApp = async () => {
        setExporting(true);
        try {
            const { envelope, filename, warnings } = await studioAppsApi.exportApp(app.id);
            saveJsonFile(filename, envelope);
            const message = t('studio_app_transfer.exported', 'App exported with empty tables.');
            toast.success([message, ...warnings].join(' '));
        } catch (err) {
            const message = messageOf(err, t('studio_app_transfer.export_failed', 'Could not export the app.'));
            const details = errorBodyRecord(err)?.details;
            toast.error(Array.isArray(details) ? [message, ...details.slice(0, 3)].join(' ') : message);
        } finally {
            setExporting(false);
        }
    };

    const item = (label: string, Icon: LucideIcon, onClick: () => void, danger = false) => (
        <button
            type="button"
            role="menuitem"
            onClick={(e) => { e.stopPropagation(); setOpen(false); onClick(); }}
            className={
                'w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left transition-colors ' +
                (danger ? 'text-rose-500 hover:bg-rose-500/10' : 'hover:bg-[var(--bg-tertiary)]')
            }
            style={danger ? undefined : { color: 'var(--text-primary)' }}
        >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            {label}
        </button>
    );

    return (
        <div
            ref={rootRef}
            className="absolute top-2 right-2"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
        >
            <IconButton
                ariaLabel={t('studio_apps_bi.list.actions_for', 'Actions for {name}', { name: app.name })}
                title={t('studio_apps_bi.list.app_actions', 'App actions')}
                size="sm"
                onClick={() => setOpen((v) => !v)}
                className={open || exporting ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity'}
            >
                {exporting ? <Loader2 className="animate-spin" /> : <MoreVertical />}
            </IconButton>
            {open && (
                <div
                    role="menu"
                    className="absolute right-0 mt-1 w-max min-w-36 py-1 rounded-lg border shadow-lg z-20 [border-color:var(--border-subtle)] [background:var(--bg-secondary)]"
                >
                    {item(t('studio_apps_bi.list.open', 'Open'), FolderOpen, onOpen)}
                    {item(t('studio_apps_bi.list.rename', 'Rename'), Pencil, onRename)}
                    {!exporting && item(t('studio_app_transfer.export', 'Export without table data'), Download, downloadApp)}
                    {item(t('studio_apps_bi.list.delete', 'Delete'), Trash2, onDelete, true)}
                </div>
            )}
        </div>
    );
}

export default OwnerMenu;
