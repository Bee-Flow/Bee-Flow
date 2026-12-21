import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import AppList from './AppList';
import type { OpenOptions } from './list/types';
import BuilderChatPane from './chat/BuilderChatPane';
import type { AppMetaUpdate } from './chat/useBuilderTurn';
import AppEditorShell from './editor/AppEditorShell';
import type { HeaderApp, PanelView } from './editor/header/headerModel';
import { AppPlaceContext, placeFromRoute, useAppAddress } from './editor/appPlace';
import { studioAppsApi } from './studioAppsApi';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorStatus } from '@/utils/caughtError';
import toast from '@/components/shared/Toast';
import { askForBuilders } from './collab/useWaitingCount';
import { mayDo } from './collab/buildRights';
import { isLostAccess } from './collab/errorText';

/**
 * What opening an app comes to: the editor for its owner and its builders (GET /:id answers them the
 * whole row, published or not, with `buildRole`); the app itself for someone it is only published to
 * (the answer is its published copy, read-only: there is no draft to edit, and an editor without one
 * looks like an empty app); `noLongerBuilds` when that someone built it before and was taken off it.
 */
type Opening = { edit: HeaderApp } | { use: string; noLongerBuilds: boolean } | null;

async function appToOpen(id: string): Promise<Opening> {
    const res: { app?: HeaderApp; readOnly?: boolean; noLongerBuilds?: boolean } | null = await studioAppsApi.getApp(id);
    if (!res?.app?.id) return null;
    if (res.readOnly) return { use: res.app.id, noLongerBuilds: res.noLongerBuilds === true };
    return { edit: res.app };
}

/**
 * What opening an app comes to for this person: the editor (a builder opens the app from its draft,
 * published or not), or where they go instead with what they are told: the app to use for someone
 * it is only published to, the Studio's list for someone taken off its builders. Null after a
 * refusal said in plain words (the request's own text, "Failed to fetch" or a status line, says
 * nothing to a person).
 */
async function openingOf(id: string, t: TranslateFn): Promise<{ edit: HeaderApp } | { goTo: string } | null> {
    try {
        const opening = await appToOpen(id);
        if (!opening) throw new Error(t('studio_apps_edit.index.not_found', 'App not found'));
        if ('edit' in opening) return opening;
        if (opening.noLongerBuilds) toast.info(t('studio_builders.no_longer_builder_use', 'You no longer build this app. It opens for you as an app to use.'));
        return { goTo: `apps/${opening.use}` };
    } catch (err) {
        if (isLostAccess(err)) {
            toast.info(t('studio_builders.no_longer_builder', 'You no longer build this app.'));
            return { goTo: 'studio/apps' };
        }
        const status = errorStatus(err);
        toast.error(status === 404 || status === 403
            ? t('studio_apps_edit.index.not_available', 'This app is not available to you.')
            : t('studio_apps_edit.index.open_failed', 'Could not open the app.'));
        return null;
    }
}

export interface AppStudioSectionProps {
    initialAppId?: string | null;
    /** The view the deep-linked app opens on: 'data' its data model (studio/apps/<id>/data), 'logic', 'roles', 'tests', 'builders' its builders. */
    initialAppView?: string | null;
    /** The Data subtab it opens on (studio/apps/<id>/data/<subtab>). */
    initialAppTab?: string | null;
    onNavigate?: (path: string, options?: { replace?: boolean }) => void;
    onEditingChange?: (editing: boolean) => void;
}

function useReportEditing(editing: boolean, onEditingChange: AppStudioSectionProps['onEditingChange']) {
    const onEditingChangeRef = useRef(onEditingChange);
    useEffect(() => { onEditingChangeRef.current = onEditingChange; });

    // Report fullscreen editing only when the boolean actually flips; reset
    // on unmount so a closed Studio never sticks in "editing".
    useEffect(() => {
        onEditingChangeRef.current?.(editing);
        return () => { if (editing) onEditingChangeRef.current?.(false); };
    }, [editing]);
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
    initialAppView = null, initialAppTab = null,
    onNavigate = () => {},
    onEditingChange = () => {},
}: AppStudioSectionProps) {
    const { t } = useTranslation();
    const [openApp, setOpenApp] = useState<HeaderApp | null>(null);
    const [opening, setOpening] = useState(false);
    // What the editor opens with: a "Remix with AI" prompt, and the view and Data subtab a link or a reload names.
    const [openWith, setOpenWith] = useState<OpenOptions & { view: PanelView | null; tab: string | null }>({ prompt: '', view: null, tab: null });
    const didAutoOpen = useRef(false);

    // Refs for the callbacks so an unstable identity from the parent never
    // re-fires the reporting effect — same stabilisation as Studio/index.jsx
    // (the React #185 editing-loop fix).
    const onNavigateRef = useRef(onNavigate);
    useEffect(() => { onNavigateRef.current = onNavigate; });
    useReportEditing(!!openApp, onEditingChange);

    const { value: placeValue, begin, forget } = useAppAddress(onNavigateRef, openWith.tab); // where in the open app the person is: the address follows it
    const openById = useCallback(async (id: string, { prompt = '', brief, view = null, tab = null }: Partial<OpenOptions> & { view?: PanelView | null; tab?: string | null } = {}) => {
        setOpening(true);
        try {
            const out = await openingOf(id, t);
            if (out && 'goTo' in out) onNavigateRef.current?.(out.goTo);
            else if (out) {
                // A gallery open also updates the URL. Its echo must not replace the request with an empty deep link.
                didAutoOpen.current = true;
                setOpenWith({ prompt: prompt || '', brief, view, tab });
                setOpenApp(out.edit);
                onNavigateRef.current?.(begin(out.edit.id, { view: view ?? 'edit', tab }));
            }
        } finally {
            setOpening(false);
        }
    }, [t, begin]);

    // Deep link: auto-open the app in the URL exactly once (mirrors the
    // didAutoSelect pattern in WebpagesPage).
    useEffect(() => {
        if (!initialAppId || didAutoOpen.current) return;
        didAutoOpen.current = true;
        // studio/apps/<id>/builders (a notice that changes wait): the Roles view on its Builders tab.
        if (initialAppView === 'builders') askForBuilders(initialAppId);
        openById(initialAppId, placeFromRoute(initialAppView, initialAppTab));
    }, [initialAppId, initialAppView, initialAppTab, openById]);

    const handleOpenFromList = useCallback((app: { id?: string } | null | undefined, openOptions: Partial<OpenOptions> = {}) => {
        if (app?.id) openById(app.id, openOptions);
    }, [openById]);

    const handleClose = useCallback(() => {
        forget();
        setOpenApp(null);
        onNavigateRef.current?.('studio/apps');
    }, [forget]);

    // The editor reports metadata/publish changes (rename, publish state…);
    // keep the open row in sync so the shell chrome stays fresh.
    const handleAppUpdated = useCallback((app: HeaderApp | AppMetaUpdate | null | undefined) => {
        if (!app?.id) return;
        setOpenApp((prev) => (prev && prev.id === app.id ? { ...prev, ...app } : prev));
    }, []);

    if (openApp) {
        return (
            <AppPlaceContext.Provider value={placeValue}><AppEditorShell
                key={openApp.id}
                app={openApp}
                initialView={openWith.view}
                startWithChat={Boolean(openWith.prompt || openWith.brief)}
                onClose={handleClose} onAppUpdated={handleAppUpdated}
                onOpenAsViewer={() => { const id = openApp.id; forget(); setOpenApp(null); onNavigateRef.current?.(`apps/${id}`); }}
                // The AI builder is the owner's (server: appStudio/buildRights.mts ai_builder): a builder gets no pane.
                chatSlot={mayDo(openApp, 'ai_builder') ? <BuilderChatPane appId={openApp.id} initialPrompt={openWith.prompt} initialBrief={openWith.brief} onAppUpdated={handleAppUpdated} /> : undefined}
            /></AppPlaceContext.Provider>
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
                    <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" aria-hidden="true" />
                    <span className="ml-2 text-sm text-[var(--text-secondary)]">{t('studio_apps_edit.index.opening', 'Opening…')}</span>
                </div>
            )}
        </div>
    );
}
