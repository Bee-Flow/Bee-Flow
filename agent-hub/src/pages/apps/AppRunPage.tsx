import { CircleSlash, RefreshCw, Users } from 'lucide-react';
import { persistKeyFor } from '@/components/admin/Studio/AppStudio/runtime/variables/persistedVariables';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppDataScope from '../../components/admin/Studio/AppStudio/runtime/AppDataScope';
import AppRenderer from '../../components/admin/Studio/AppStudio/runtime/AppRenderer';
import AppShell from '../../components/admin/Studio/AppStudio/runtime/AppShell';
import BackgroundRunTray from '@/components/admin/Studio/AppStudio/runtime/BackgroundRunTray';
import { buildScope } from '../../components/admin/Studio/AppStudio/runtime/RuntimeContext';
import { CANVAS_GROUND, themeVars } from '../../components/admin/Studio/AppStudio/runtime/themeVars';
import { appDesignProps } from '../../components/admin/Studio/AppStudio/runtime/appDesign';
import AppFontLoader from '../../components/admin/Studio/AppStudio/runtime/AppFontLoader';
import AppVersionBanner from '../../components/admin/Studio/AppStudio/runtime/AppVersionBanner';
import { subscribeAppVersion } from '../../components/admin/Studio/AppStudio/runtime/appVersionSignal';
import { mergeFormValues } from '../../components/admin/Studio/AppStudio/runtime/formValues';
import useActionRunner from '../../components/admin/Studio/AppStudio/runtime/useActionRunner';
import ClientTriggers from '@/components/admin/Studio/AppStudio/runtime/triggers/ClientTriggers';
import useConfirmDialog from '../../components/admin/Studio/AppStudio/runtime/useConfirmDialog';
import useRunNavigation from '@/components/admin/Studio/AppStudio/runtime/useRunNavigation';
import { openingRoute, previewRoleFor, type ScreenParams } from '@/components/admin/Studio/AppStudio/runtime/screenRoute';
import { BrowserRunProvider, useBrowserRunStore } from '../../components/admin/Studio/AppStudio/runtime/BrowserRunContext';
import { studioAppsApi } from '../../components/admin/Studio/AppStudio/studioAppsApi';
import EmptyState from '../../components/shared/EmptyState';
import { Button } from '@/ui/Button';
import RequiredConnectionsBanner from '../../components/shared/RequiredConnectionsBanner';
import useTranslation from '../../hooks/useTranslation';
import { isNextcloudEmbed } from '../../utils/helpers';
import { rememberAppOpened } from './AppsHomePage';
import type { DataState } from '../../components/admin/Studio/AppStudio/runtime/DataContext';
import type { ShellDefinition, RuntimePayload, RuntimeLoadError, RunState, ConnectionsPreflightProps, RunBodyProps, RunSurfaceProps, AppRunPageProps } from './AppRunPage.types';
import { useDataConnectors } from '../../api/queries/apps';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { navigate } from '@/router/history';
export type { ShellDefinition } from './AppRunPage.types';

const EMPTY_PROVIDERS: string[] = [];

function homeScreenOf(definition: ShellDefinition | null | undefined): string | null {
    return definition?.homeScreenId || definition?.screens?.[0]?.id || null;
}

function ConnectionsPreflight({ appId }: ConnectionsPreflightProps) {
    const providersQuery = useDataConnectors(appId);
    const providers = providersQuery.data ?? EMPTY_PROVIDERS;

    if (providers.length === 0) return null;
    return (
        // shrink-0: this is a sibling of the renderer inside AppShell's <main>.
        // On a full-height screen the renderer claims the remaining space, and
        // without this the banner would be squeezed instead of the app.
        <div className="shrink-0 px-4 pt-3">
            <RequiredConnectionsBanner
                resourceType="studio_app"
                resourceId={appId}
                providers={providers}
                purpose="to load this app's data"
            />
        </div>
    );
}

function RunBody({
    appId, definition, screenId, onNavigate, onExit, viewer, previewRole,
    actionState, runAction, vars, setVar, forms, screenParams, registerFormValue,
    dataState, refresh, onDataState, refreshRef, versionBanner = null, chrome = 'app', publicHeader = null,
}: RunBodyProps) {
    useEffect(() => { onDataState(dataState); }, [onDataState, dataState]);
    useEffect(() => { refreshRef.current = refresh; }, [refreshRef, refresh]);

    const renderer = (
        <AppRenderer
            definition={definition}
            screenId={screenId}
            mode="run"
            actionState={actionState}
            dataState={dataState}
            runAction={runAction}
            currentUser={viewer}
            previewRole={previewRole}
            vars={vars}
            setVar={setVar}
            forms={forms}
            screenParams={screenParams}
            registerFormValue={registerFormValue}
        />
    );
    // onOpen, timers and watchers (schema 3): only this live surface fires them, never the editor or a screenshot.
    const triggers = (
        <ClientTriggers definition={definition} screenId={screenId} screenParams={screenParams} runAction={runAction}
            actionState={actionState} dataState={dataState} vars={vars} forms={forms} currentUser={viewer} />
    );

    // 'bare' is the PUBLIC page (pages/apps/PublicAppPage.jsx): no AppShell, so
    // no nav bar, no user menu and no "Alle apps" exit — an anonymous visitor
    // filling in a form has no account to show and nowhere else in the product
    // to go. The connections pre-flight is skipped for the same reason: it asks
    // about per-viewer integrations, which an anonymous visitor cannot connect
    // (and the public transport 404s the call anyway).
    if (chrome === 'bare') {
        return (
            <div className="h-full min-h-0 flex flex-col" style={{ background: CANVAS_GROUND, color: 'var(--text-primary)' }}>
                {versionBanner}
                {publicHeader}
                {triggers}
                <div className="flex-1 min-h-0 overflow-auto">{renderer}</div>
            </div>
        );
    }

    return (
        <AppShell
            definition={definition}
            screenId={screenId}
            onNavigate={onNavigate}
            viewer={viewer}
            appId={appId}
            onExit={onExit}
            previewRole={previewRole}
        >
            {versionBanner}
            <ConnectionsPreflight appId={appId} />
            {triggers}
            {renderer}
        </AppShell>
    );
}

export function RunSurface({
    appId, draft, definition, screenId, viewer, onNavigate, versionBanner = null, hideExit = false, chrome = 'app', publicHeader = null,
    urlRoute = false, homeScreenId = null, initialScreenParams = null,
}: RunSurfaceProps) {
    const { confirm, dialog } = useConfirmDialog();
    const [forms, setForms] = useState<Record<string, Record<string, unknown>>>({});

    // "Alle apps" in the shell's user menu → the published-apps directory.
    // A move of the router, as AppsHomePage's card links are (router/inAppLinks): inside Nextcloud a page load of
    // /app/apps is a page Nextcloud does not have.
    // Suppressed (onExit=null hides the menu entry) when the app runs as its
    // own Nextcloud page: /app/apps is not a navigable URL inside that iframe,
    // and "leave the app" there means picking another icon in Nextcloud's own
    // top bar.
    const handleExit = useCallback(() => {
        navigate('/app/apps');
    }, []);

    // mergeFormValues keeps `prev` when the values are unchanged, so a form
    // re-publishing what the scope already has cannot re-memo buildScope and
    // ripple a re-render through every bound component on the screen.
    const registerFormValue = useCallback((formName: string | null, values: { [x: string]: unknown; }|null|undefined) => {
        setForms((prev) => mergeFormValues(prev, formName, values));
    }, []);

    // Role gating mirrors the editor's view-as-role; fails closed for a viewer
    // without a role (see previewRoleFor).
    const previewRole = previewRoleFor(viewer);

    // The ONE navigation callback (shell nav, navigate actions and effects),
    // plus the URL per screen for the hosts that ask for it (urlRoute).
    const { screenParams, handleNavigate } = useRunNavigation({ urlRoute, definition, homeScreenId, previewRole, onNavigate, initialScreenParams });

    // Mirrored up from RunBody (see its docblock).
    const [runnerDataState, setRunnerDataState] = useState<DataState>({});
    const refreshRef = useRef<RunBodyProps['refresh']>(null);
    const handleRefresh = useCallback((...args: Parameters<RunBodyProps['refresh']>) => refreshRef.current?.(...args), []);

    // The live-browse frame store: created above the runner so its `publish`
    // can be the runner's onBrowseEvent, and provided below to the renderer so
    // a browser_view can read the frames.
    const browseStore = useBrowserRunStore();

    const { actionState, runAction, vars, setVar } = useActionRunner(appId, definition, {
        draft,
        onNavigate: handleNavigate,
        confirm,
        dataState: runnerDataState,
        currentUser: viewer,
        onRefresh: handleRefresh,
        // The same two roots the renderer's scope carries. Without them a step
        // formula reading screen.params.<name> — how a detail screen learns
        // which record it is showing — resolved to undefined.
        forms,
        screen: { id: screenId, params: screenParams },
        onBrowseEvent: browseStore.publish,
        // Kept variables (schema 3 persist): only for a signed-in viewer, never on a public page.
        persistKey: persistKeyFor(appId, viewer, !!draft),
    });

    // The live scope dynamic binding filters resolve against — buildScope's
    // shape, never a fork. dataState is deliberately absent: the fetch layer
    // must not depend on its own results.
    const scope = useMemo(() => buildScope({
        currentUser: viewer,
        vars,
        forms,
        screen: { id: screenId, params: screenParams },
    }), [viewer, vars, forms, screenId, screenParams]);

    // Background refresh cadence, authored per screen (screen.refreshInterval,
    // in seconds; 0 = off).
    const refreshMs = useMemo(() => {
        const screen: { id?: string; refreshInterval?: number } | undefined = (definition?.screens || []).find((s: { id: string|null; }) => s.id === screenId);
        return (screen?.refreshInterval || 0) * 1000;
    }, [definition, screenId]);

    return (
        <BrowserRunProvider value={browseStore}>
            <AppDataScope
                appId={appId}
                definition={definition}
                screenId={screenId}
                sample={false}
                draft={draft}
                scope={scope}
                refreshMs={refreshMs} sectionRole={previewRole}
            >
                {(dataState, { refresh }) => (
                    <RunBody
                        appId={appId}
                        definition={definition}
                        screenId={screenId}
                        onNavigate={handleNavigate}
                        onExit={hideExit ? null : handleExit}
                        viewer={viewer}
                        previewRole={previewRole}
                        actionState={actionState}
                        runAction={runAction}
                        vars={vars}
                        setVar={setVar}
                        forms={forms}
                        screenParams={screenParams}
                        registerFormValue={registerFormValue}
                        dataState={dataState}
                        refresh={refresh}
                        onDataState={setRunnerDataState}
                        refreshRef={refreshRef}
                        versionBanner={versionBanner}
                        chrome={chrome} publicHeader={publicHeader}
                    />
                )}
            </AppDataScope>
            <BackgroundRunTray actionState={actionState} appId={appId} />{dialog}
        </BrowserRunProvider>
    );
}

export default function AppRunPage({ appId, draft = false }: AppRunPageProps) {
    // Only read at render time (the error screen) — never a dependency of
    // load(): see the GENERIC_LOAD_ERROR note in AppsHomePage.jsx for why a
    // per-render `t` in an effect's dependency list refetches forever.
    const { t } = useTranslation();
    const [state, setState] = useState<RunState>({ status: 'loading', payload: null, error: null });
    const [screenId, setScreenId] = useState<string | null>(null);
    const [entryParams, setEntryParams] = useState<ScreenParams | null>(null);

    // Opened from the app's own entry in Nextcloud's app menu (the connector
    // mounts the iframe with ?ncStudioApp=<id>). Computed once — the param is
    // part of the iframe URL and never changes while the page is mounted.
    const [ncAppMenuEmbed] = useState(() => {
        if (!isNextcloudEmbed()) return false;
        try { return !!new URLSearchParams(window.location.search).get('ncStudioApp'); }
        catch { return false; }
    });

    const load = useCallback(async () => {
        setState({ status: 'loading', payload: null, error: null });
        try {
            const payload = await studioAppsApi.getRuntime(appId, { draft });
            // A link to a screen (#/s/<id>) opens that screen when this viewer
            // may see it; anything else opens the home screen, as before.
            const entry = openingRoute(payload?.definition, homeScreenOf(payload?.definition), previewRoleFor(payload?.viewer));
            setScreenId(entry.screenId);
            setEntryParams(entry.params);
            setState({ status: 'ready', payload, error: null });
        } catch (err) {
            setState({ status: 'error', payload: null, error: err as RuntimeLoadError });
        }
    }, [appId, draft]);

    useEffect(() => { load(); }, [load]);

    // Publishing used to be invisible to anyone already inside the app: the
    // definition is fetched once, so a republish left this session rendering an
    // old app against a new schema. The data calls it makes anyway report the
    // server's published version; when that moves past ours, offer a reload.
    const loadedVersion = state.payload?.appVersion ?? null;
    const [staleVersion, setStaleVersion] = useState(false);
    useAdjustOnChange([appId, draft, loadedVersion], () => setStaleVersion(false));
    useEffect(() => {
        if (draft || loadedVersion === null) return undefined;
        return subscribeAppVersion(appId, (version) => {
            if (version !== loadedVersion) setStaleVersion(true);
        });
    }, [appId, draft, loadedVersion]);

    // Browser tab shows the app's name while the page is mounted.
    const appName = state.payload?.name || null;
    useEffect(() => {
        if (!appName) return undefined;
        const previous = document.title;
        document.title = appName;
        return () => { document.title = previous; };
    }, [appName]);

    // APPS-05: opening an app is the whole signal behind the directory's
    // "Recently used" section. It is stamped HERE, at the destination, rather
    // than on the tile that was clicked, so a bookmark, a link from a colleague
    // and the sidebar all count exactly like a tile does. Two things it is
    // deliberately not: it never fires for a `draft` preview (that is the
    // builder inspecting their own work, not a reader reaching for a tool), and
    // it never fires for a load that failed — a 404 is not an open. The record
    // stays on this device in per-user scoped storage; see AppsHomePage.
    const openedAppId = state.status === 'ready' && !draft ? appId : null;
    useEffect(() => { rememberAppOpened(openedAppId); }, [openedAppId]);

    const definition = state.payload?.definition || null;

    if (state.status === 'loading') {
        return (
            <div
                className="h-full min-h-0 flex flex-col animate-pulse bg-[var(--bg-primary)]"
                role="status"
                aria-label={t('apps.run.loading_label', 'Loading app')}
            >
                <div
                    className="shrink-0 flex items-center gap-3 border-b px-4 py-2.5 border-[var(--border-default)] bg-[var(--bg-card)]"
                >
                    <div className="h-7 w-7 rounded-md bg-[var(--bg-secondary)]" />
                    <div className="h-3.5 w-36 rounded bg-[var(--bg-secondary)]" />
                </div>
                <div className="flex-1 w-full max-w-[960px] mx-auto p-4 space-y-3">
                    <div className="h-6 w-1/3 rounded bg-[var(--bg-secondary)]" />
                    <div className="h-24 w-full rounded-lg bg-[var(--bg-secondary)]" />
                    <div className="h-40 w-full rounded-lg bg-[var(--bg-secondary)]" />
                </div>
                <span className="sr-only">{t('apps.loading_short', 'Loading…')}</span>
            </div>
        );
    }

    if (state.status === 'error') {
        const status = state.error?.status;
        // The server distinguishes "published to groups you are not in" (403
        // not_in_audience — you are in the org, the app exists, the owner can
        // widen it) from the uniform 404 a stranger gets. Inside Nextcloud the
        // app's icon is instance-wide, so this is the screen a colleague
        // outside the audience lands on; it has to say what to do about it.
        const restricted = status === 403 && state.error?.code === 'not_in_audience';
        const notAvailable = status === 403 || status === 404;
        let title: string, description: string;
        if (restricted) {
            title = t('apps.run.restricted_title', 'This app is shared with specific groups');
            description = t('apps.run.restricted_body', 'It is published to specific groups in your organization and you are not in one of them. Ask the app’s owner or your administrator to share it with your group.');
        } else if (notAvailable) {
            title = t('apps.run.not_available_title', 'This app is not available to you');
            description = t('apps.run.not_available_body', 'It may be unpublished, or you may not have access. Ask the app’s owner to publish it or share it with your group.');
        } else {
            title = t('apps.run.load_failed_title', 'Could not load this app');
            description = state.error?.message || t('apps.run.load_failed_body', 'Something went wrong while loading the app.');
        }
        return (
            <div className="h-full bg-[var(--bg-primary)]">
                <EmptyState
                    icon={restricted ? <Users className="w-12 h-12" /> : <CircleSlash className="w-12 h-12" />}
                    title={title}
                    description={description}
                    action={(
                        <div className="flex flex-wrap justify-center gap-2">
                            {/* The way out is the main action when retrying cannot change the answer; inside Nextcloud there is no list to go back to. */}
                            {!ncAppMenuEmbed && (
                                <Button variant={notAvailable ? 'primary' : 'secondary'} onClick={() => navigate('/app/apps')}>{t('meetings_flow.back_to_apps', 'Back to Apps')}</Button>
                            )}
                            <Button variant={notAvailable && !ncAppMenuEmbed ? 'secondary' : 'primary'} icon={RefreshCw} onClick={load}>{t('apps.run.try_again', 'Try again')}</Button>
                        </div>
                    )}
                />
            </div>
        );
    }

    const design = appDesignProps(definition);
    return (
        <div
            className={`h-full min-h-0${design.className ? ` ${design.className}` : ''}`}
            style={{ ...themeVars(definition?.theme), ...design.style }}
        >
            <AppFontLoader definition={definition} />
            <RunSurface
                appId={appId}
                draft={draft}
                definition={definition}
                screenId={screenId}
                viewer={state.payload?.viewer || null}
                onNavigate={setScreenId}
                versionBanner={staleVersion ? <AppVersionBanner onReload={load} /> : null}
                hideExit={ncAppMenuEmbed}
                urlRoute
                homeScreenId={homeScreenOf(definition)}
                initialScreenParams={entryParams}
            />
        </div>
    );
}
