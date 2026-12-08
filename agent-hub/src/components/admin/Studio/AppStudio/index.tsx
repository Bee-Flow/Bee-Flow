import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppList from './AppList';
import BuilderChatPane from './chat/BuilderChatPane';
import type { AppMetaUpdate } from './chat/useBuilderTurn';
import AppEditorShell from './editor/AppEditorShell';
import type { HeaderApp } from './editor/header/headerModel';
import { studioAppsApi } from './studioAppsApi';
import useTranslation from '@/hooks/useTranslation';
import { errorStatus, messageOf } from '@/utils/caughtError';
import toast from '@/components/shared/Toast';

export interface AppStudioSectionProps {
    initialAppId?: string | null;
    /** The view the deep-linked app opens on: 'data' opens its data model (studio/apps/<id>/data). */
    initialAppView?: string | null;
    onNavigate?: (path: string) => void;
    onEditingChange?: (editing: boolean) => void;
}

/**
 * App Studio — Studio section entry ("Apps" tab).
 *
 * No app open → the AppList gallery; an app open (deep link via initialAppId,
 * or a card click) → the fullscreen AppEditorShell. The section reports
 * fullscreen editing to the Studio shell through onEditingChange(bool) so the
 * tab bar hides while the editor is up (same contract as Agents/Automations),
 * and mirrors the webpages URL pattern via onNavigate('studio/apps/<id>' |
 * 'studio/apps').
 *
 * Opening always refetches the full row (getApp) so the editor receives one
 * consistent shape — the gallery rows are meta-only (no definition).
 */
export default function AppStudioSection({
    initialAppId = null,
    initialAppView = null,
    onNavigate = () => {},
    onEditingChange = () => {},
}: AppStudioSectionProps) {
    const { t } = useTranslation();
    const [openApp, setOpenApp] = useState<HeaderApp | null>(null);
    const [opening, setOpening] = useState(false);
    // What the editor opens with: the prompt of a "Remix with AI" open for the builder composer, and the
    // view (the data model for a deep link that asks for it, else the canvas).
    const [openWith, setOpenWith] = useState<{ prompt: string; view: 'data' | null }>({ prompt: '', view: null });
    const didAutoOpen = useRef(false);

    // Refs for the callbacks so an unstable identity from the parent never
    // re-fires the reporting effect — same stabilisation as Studio/index.jsx
    // (the React #185 editing-loop fix).
    const onNavigateRef = useRef(onNavigate);
    useEffect(() => { onNavigateRef.current = onNavigate; });
    const onEditingChangeRef = useRef(onEditingChange);
    useEffect(() => { onEditingChangeRef.current = onEditingChange; });

    // Report fullscreen editing only when the boolean actually flips; reset
    // on unmount so a closed Studio never sticks in "editing".
    const editing = !!openApp;
    useEffect(() => {
        onEditingChangeRef.current?.(editing);
        return () => { if (editing) onEditingChangeRef.current?.(false); };
    }, [editing]);

    const openById = useCallback(async (id: string, { prompt = '', view = null }: { prompt?: string; view?: 'data' | null } = {}) => {
        setOpening(true);
        try {
            const res = await studioAppsApi.getApp(id);
            const app = res?.app;
            if (!app?.id) throw new Error(t('studio_apps_edit.index.not_found', 'App not found'));
            setOpenWith({ prompt: prompt || '', view });
            setOpenApp(app);
            onNavigateRef.current?.(`studio/apps/${app.id}`);
        } catch (err) {
            toast.error(errorStatus(err) === 404
                ? t('studio_apps_edit.index.not_available', 'This app is not available to you.')
                : messageOf(err, t('studio_apps_edit.index.open_failed', 'Could not open the app.')));
        } finally {
            setOpening(false);
        }
    }, [t]);

    // Deep link: auto-open the app in the URL exactly once (mirrors the
    // didAutoSelect pattern in WebpagesPage).
    useEffect(() => {
        if (!initialAppId || didAutoOpen.current) return;
        didAutoOpen.current = true;
        openById(initialAppId, { view: initialAppView === 'data' ? 'data' : null });
    }, [initialAppId, initialAppView, openById]);

    const handleOpenFromList = useCallback((app: { id?: string } | null | undefined, openOptions: { remix?: boolean; prompt?: string } = {}) => {
        if (app?.id) openById(app.id, { prompt: openOptions?.remix ? openOptions.prompt : '' });
    }, [openById]);

    const handleClose = useCallback(() => {
        setOpenApp(null);
        onNavigateRef.current?.('studio/apps');
    }, []);

    // The editor reports metadata/publish changes (rename, publish state…);
    // keep the open row in sync so the shell chrome stays fresh.
    const handleAppUpdated = useCallback((app: HeaderApp | AppMetaUpdate | null | undefined) => {
        if (!app?.id) return;
        setOpenApp((prev) => (prev && prev.id === app.id ? { ...prev, ...app } : prev));
    }, []);

    if (openApp) {
        return (
            <AppEditorShell
                app={openApp}
                initialView={openWith.view}
                onClose={handleClose}
                onAppUpdated={handleAppUpdated}
                chatSlot={<BuilderChatPane appId={openApp.id} initialPrompt={openWith.prompt} onAppUpdated={handleAppUpdated} />}
            />
        );
    }

    return (
        <div className="relative h-full">
            <AppList onOpen={handleOpenFromList} />
            {opening && (
                <div
                    className="absolute inset-0 z-10 flex items-center justify-center [background:color-mix(in_srgb,var(--bg-primary)_70%,transparent)]"
                    role="status"
                    aria-live="polite"
                >
                    <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" />
                    <span className="sr-only">{t('studio_apps_edit.index.opening', 'Opening…')}</span>
                </div>
            )}
        </div>
    );
}
