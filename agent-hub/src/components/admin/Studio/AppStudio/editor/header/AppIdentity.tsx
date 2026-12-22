import { Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { HeaderApp } from './headerModel';
import useTranslation from '@/hooks/useTranslation';
import { kindTileStyle } from '@/components/shared/kindColors';
import toast from '@/components/shared/Toast';
import { studioAppsApi } from '../../studioAppsApi';
import AppIcon from '@/components/icons/AppIcon';
import { errorMessage } from '@/utils/caughtError';

interface AppNameFieldProps {
    app: HeaderApp;
    /** Renaming is off while the AI streams and on a managed app. */
    locked: boolean;
    isManaged: boolean;
    /** A builder: renaming the app (and its icon) is the owner's; the name says so instead. */
    ownerOnly?: boolean;
    noteRefusal: (err: unknown) => boolean;
    onAppUpdated?: (app: HeaderApp) => void;
}

/** The app's name in the header: a button that turns into an inline rename field. */
function AppNameField({ app, locked, isManaged, ownerOnly = false, noteRefusal, onAppUpdated }: AppNameFieldProps) {
    const { t } = useTranslation();
    const [editingName, setEditingName] = useState(false);
    const [nameDraft, setNameDraft] = useState(app?.name || '');
    const nameInputRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (editingName) nameInputRef.current?.select();
    }, [editingName]);

    const commitName = async () => {
        setEditingName(false);
        const name = nameDraft.trim();
        if (!name || name === app?.name) {
            setNameDraft(app?.name || '');
            return;
        }
        try {
            const updated = await studioAppsApi.updateApp(app.id, { name });
            onAppUpdated?.(updated?.app || updated || { ...app, name });
        } catch (err) {
            noteRefusal(err);
            setNameDraft(app?.name || '');
            const message = errorMessage(err);
            toast.error((typeof message === 'string' && message) || t('app_studio.header.rename_failed', 'Could not rename the app.'));
        }
    };

    if (editingName) {
        return (
            <input
                ref={nameInputRef}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') commitName();
                    else if (e.key === 'Escape') {
                        setNameDraft(app?.name || '');
                        setEditingName(false);
                    }
                }}
                aria-label={t('app_studio.header.name_aria', 'App name')}
                className="min-w-12 w-48 @max-[760px]/edhead:flex-1 rounded border px-2 py-1 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-hover)] [background:var(--bg-secondary)] [border-color:var(--accent-primary)] [color:var(--text-primary)]!"
            />
        );
    }
    return (
        <button
            type="button"
            onClick={() => !locked && !isManaged && !ownerOnly && setEditingName(true)}
            title={isManaged ? t('managed_part.read_only_hint', 'Read-only: this part is managed by a Solution stage.')
                : ownerOnly ? t('studio_builders.owner_only', 'Only the owner of this app can do that.') : t('app_studio.header.rename', 'Rename app')}
            className="group inline-flex min-w-12 shrink @max-[760px]/edhead:flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-sm font-semibold hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)]"
            data-testid="app-name"
        >
            <span className="truncate max-w-[14rem]">{app?.name || t('app_studio.header.untitled', 'Untitled app')}</span>
            {ownerOnly ? null : (
                <Pencil
                    className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 text-[var(--text-tertiary)]"
                    aria-hidden="true"
                />
            )}
        </button>
    );
}

/** App identity + rename — the 28px kind tile of every Studio header, then the name. */
export default function AppIdentity({ icon, ...nameProps }: AppNameFieldProps & { icon?: string }) {
    const tile = kindTileStyle('app', { size: 28, pct: 18 });
    return (
        <>
            {/* The tile is decoration: a narrow header gives its room to the name. */}
            <span className="flex shrink-0 @max-[44rem]/edhead:hidden">
                <span style={tile.tile} data-testid="studio-section-kind" data-kind="app" aria-hidden="true">
                    <AppIcon name={icon || nameProps.app?.icon || 'LayoutGrid'} style={tile.glyph} />
                </span>
            </span>
            <AppNameField {...nameProps} />
        </>
    );
}
