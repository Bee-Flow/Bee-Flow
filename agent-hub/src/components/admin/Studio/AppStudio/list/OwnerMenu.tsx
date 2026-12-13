import { Download, FolderOpen, Loader2, MoreVertical, Pencil, Trash2, type LucideIcon } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { StudioApp } from './types';
import useTranslation from '@/hooks/useTranslation';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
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
    const trigger = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setOpen(false), []);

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
        <>
            <button type="button" ref={trigger}
                className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]"
                aria-label={t('studio_apps_bi.list.actions_for', 'Actions for {name}', { name: app.name })}
                title={t('studio_apps_bi.list.app_actions', 'App actions')}
                aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(v => !v)}>
                {exporting ? <Loader2 size={16} aria-hidden className="animate-spin" /> : <MoreVertical size={16} aria-hidden />}
            </button>
            <AnchoredMenu open={open} anchorRef={trigger} align="right" width={240} role="menu" onClose={close}
                aria-label={t('studio_apps_bi.list.actions_for', 'Actions for {name}', { name: app.name })}>
                {item(t('studio_apps_bi.list.open', 'Open'), FolderOpen, onOpen)}
                {item(t('studio_apps_bi.list.rename', 'Rename'), Pencil, onRename)}
                {!exporting && item(t('studio_app_transfer.export', 'Export without table data'), Download, downloadApp)}
                {item(t('studio_apps_bi.list.delete', 'Delete'), Trash2, onDelete, true)}
            </AnchoredMenu>
        </>
    );
}

export default OwnerMenu;
