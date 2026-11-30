import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from 'react';
import usePageGuards from './hooks/usePageGuards';
import useWebpageChat from './hooks/useWebpageChat';
import { useFlushRegistration, useHeaderCounts, useSaveShortcut, useSettingsSwitchEvents } from './hooks/useWebpageEditorEffects';
import { useWebpageExtraFiles, useWebpageFileActions } from './hooks/useWebpageExtraFiles';
import useWebpagePublishing from './hooks/useWebpagePublishing';
import useWebpageSave from './hooks/useWebpageSave';
import SaveStatus from './SaveStatus';
import WebpageEditorBody from './WebpageEditorBody';
import WebpageRenameDialog from './view/WebpageRenameDialog';
import WebpageShareDialog from './view/WebpageShareDialog';
import WebpageViewHeader, { type WebpageViewMode } from './view/WebpageViewHeader';
import type { WebpageSource } from './WebpageSources';
import type { ExtraContents, ExtraFileMeta, PrimarySetters, WebpagePatch, WebpageRow } from '../../api/webpageEditorTypes';
import { api } from '../../api/webpagesApi';
import type { RetryModelTiers } from '../../components/chat/MessageItem/MessageActionsRow';
import type { OrgGroup } from '../../api/queries/orgGroups';
import { managedOf } from '../../utils/managedPart';
import type { ChatMessage } from '../../hooks/useChatEngine/types';
import downloadWebpageZip from '../../utils/downloadWebpageZip';
import ShareLinksMenu from '@/components/agents/AgentWizard/pickers/ShareLinksMenu';
import ManagedPartBanner from '@/components/shared/ManagedPartBanner';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { EditorPage, ItemPage } from '@/ui/PageTemplates';
import { Tabs } from '@/ui/Tabs';

/**
 * Sections a viewer never reaches. Not cosmetic: `GET /:id/versions` and every
 * save are owner-scoped and answer 404 to anyone else, so offering these would
 * be offering an action the screen cannot carry out. `change` is the builder
 * chat beside the preview, `code` the code editor.
 */
const OWNER_ONLY_TABS = ['change', 'code', 'history'];

/** How a page opens: read it, change it with Bee, or edit its code. */
export type WebpageMode = WebpageViewMode;

export interface WebpageEditorPageProps {
    loaded: {
        webpage: WebpageRow;
        sources: WebpageSource[];
        files: { html: string; css: string; js: string };
        chatMessages: ChatMessage[];
        extraFiles: ExtraFileMeta[];
        extraContents: ExtraContents;
    };
    user?: { id?: string; organizationId?: string } | null;
    orgGroups?: OrgGroup[];
    modelTiers?: RetryModelTiers;
    selectedTier?: string;
    onTierChange?: (tier: string) => void;
    initialMode?: WebpageMode;
    /** The brief a page was just built from: sent to Bee once, as the first message of its chat. */
    seedPrompt?: string | null;
    onClose?: () => void;
    onToolbox?: () => void;
    onDuplicate?: (id: string) => void;
    onDelete?: (page: WebpageRow) => void;
    onSaved?: (id: string) => void;
    onMetaChange?: (id: string, patch: WebpagePatch) => void;
    flushRef?: RefObject<(() => Promise<unknown>) | null>;
    /** Apps: the page to look at, nothing to change, also for its maker (that is Studio's). */
    viewOnly?: boolean;
}

/**
 * The sections of an open page. One `activeTab` for all of them:
 *   preview  the page itself (the "Page" tab)
 *   data     links / sources / database
 *   history  the version list (owner)
 *   usedby   what depends on this page
 *   change   the page beside Bee's chat: "Ask Bee to change it" (owner)
 *   code     the code editor, under ⋯ → Advanced (owner)
 * A managed page (a Solution stage writes it) has none of the owner's
 * sections: it falls back to the page.
 */
function initialTab(mode: WebpageMode, isOwner: boolean, managed: unknown): string {
    if (!isOwner || managed || mode === 'view') return 'preview';
    return mode;
}

function useEditorTabs(initialMode: WebpageMode, isOwner: boolean, managed: unknown, initialManaged: unknown) {
    const [tabState, setActiveTab] = useState(() => initialTab(initialMode, isOwner, initialManaged));
    const activeTab = managed && OWNER_ONLY_TABS.includes(tabState) ? 'preview' : tabState;
    const handleTab = useCallback((id: string) => {
        if (!isOwner && OWNER_ONLY_TABS.includes(id)) return;
        setActiveTab(id);
    }, [isOwner]);
    // "Change in code": open the code editor on the file the turn touched.
    const [focusFile, setFocusFile] = useState<{ key: string; at: number } | null>(null);
    const handleShowInCode = useCallback((file?: string) => {
        setActiveTab('code');
        if (file) setFocusFile({ key: file, at: Date.now() });
    }, []);
    return { activeTab, handleTab, focusFile, handleShowInCode };
}

/** Sends the brief a page was built from, once, as soon as its chat is there. */
function useSeedPrompt(seedPrompt: string | null | undefined, enabled: boolean, send: (text: string, attachments: []) => void) {
    const sentRef = useRef(false);
    const sendOnce = useEffectEvent(() => {
        if (sentRef.current || !seedPrompt || !enabled) return;
        sentRef.current = true;
        send(seedPrompt, []);
    });
    useEffect(() => { sendOnce(); }, []);
}

/** All state and handlers of one open webpage. */
function useWebpageEditor({ loaded, user, orgGroups = [], selectedTier = 'fast', initialMode = 'view', seedPrompt = null, onSaved, onMetaChange, flushRef, viewOnly = false }: WebpageEditorPageProps) {
    const pageId = loaded.webpage.id;
    const [page, setPage] = useState<WebpageRow>(loaded.webpage);
    // Viewed from Apps, the maker reads the page like anyone else: changing it is done in Studio.
    const isOwner = !viewOnly && page.userId === user?.id;
    // A page a Solution stage manages is read-only for everyone: no AI builder, no
    // code editor, no history (the header does not offer those tabs either).
    const managed = managedOf(page);
    const tabs = useEditorTabs(initialMode, isOwner, managed, managedOf(loaded.webpage));
    const [sources, setSources] = useState<WebpageSource[]>(loaded.sources);
    const [html, setHtml] = useState(loaded.files.html);
    const [css, setCss] = useState(loaded.files.css);
    const [js, setJs] = useState(loaded.files.js);
    const setters = useMemo<PrimarySetters>(() => ({ html: setHtml, css: setCss, js: setJs }), []);
    const guards = usePageGuards(pageId);
    const extras = useWebpageExtraFiles(pageId, loaded, guards.isStillCurrent);
    const fileActions = useWebpageFileActions({ pageId, extras, guards });

    const save = useWebpageSave({ webpageId: pageId, html, css, js, extraContentsRef: extras.extraContentsRef, api, onSaved });
    const { flushNow, markPrimaryDirty, markExtraDirty, acceptServerSnapshot } = save;
    useFlushRegistration(flushRef, flushNow);

    const onSourceAdded = useCallback((source: unknown) => setSources(prev => [...prev, source as WebpageSource]), []);
    const chat = useWebpageChat({
        pageId, selectedTier, content: { html, css, js }, contentRef: save.contentRef, setters, markPrimaryDirty,
        initialMessages: loaded.chatMessages, extras, onSourceAdded,
    });
    useSeedPrompt(seedPrompt, isOwner && !managed, chat.sendFromChat);
    useSettingsSwitchEvents(pageId, page, setPage, onMetaChange);

    // Mark a primary slot dirty when the user types into Monaco. SSE-driven
    // updates (AI edits from chat events) bypass these so they don't mistakenly
    // mark already-saved content as dirty.
    const { changeExtraContent } = extras;
    const edits = useMemo(() => ({
        html: (v: string) => { setHtml(v); markPrimaryDirty('html'); },
        css: (v: string) => { setCss(v); markPrimaryDirty('css'); },
        js: (v: string) => { setJs(v); markPrimaryDirty('js'); },
        extra: (path: string, content: string) => { changeExtraContent(path, content); markExtraDirty(path); },
    }), [markPrimaryDirty, markExtraDirty, changeExtraContent]);
    const idePaneRef = useSaveShortcut(flushNow);

    // Only the COUNT of versions, for the badge in the header; the list itself
    // lives in WebpageHistoryTab since W4. `null` means "not asked yet", which
    // is deliberately different from 0: zero versions and never-fetched must
    // not draw the same badge.
    const [versionCount, setVersionCount] = useState<number | null>(null);
    const handleVersionsLoaded = useCallback((n: number) => setVersionCount(n), []);

    /**
     * Restore. The History tab asks for the confirmation; this is the ONLY
     * path that moves the editor state. `acceptServerSnapshot(files)` comes
     * before the setters and that is the whole trick: it re-baselines the
     * save discipline and swallows the content effect the setters cause.
     * Without it the restore would count as a fresh unsaved change and be
     * written back on top of what the server just set.
     */
    const { mountedRef } = guards;
    const handleRestoreVersion = useCallback(async (vid: string) => {
        const { files } = await api(`/${pageId}/versions/${vid}/restore`, { method: 'POST' });
        if (!mountedRef.current) return;
        acceptServerSnapshot(files);
        setHtml(files.html || '');
        setCss(files.css || '');
        setJs(files.js || '');
    }, [pageId, acceptServerSnapshot, mountedRef]);

    const publishing = useWebpagePublishing({ pageId, page, setPage, onMetaChange, flushNow, mountedRef, setError: guards.setError });

    /** Inline rename from the header's title. */
    const { isStillCurrent, reportHandlerError } = guards;
    const handleRename = useCallback(async (nextName: string) => {
        const name = (nextName || '').trim();
        if (!name || name === page.name) return;
        const targetId = pageId;
        try {
            await api(`/${targetId}`, { method: 'PUT', body: JSON.stringify({ name }) });
            if (!isStillCurrent(targetId)) return;
            setPage(prev => (prev ? { ...prev, name } : prev));
            onMetaChange?.(targetId, { name });
        } catch (err) { reportHandlerError(targetId, err); }
    }, [pageId, page.name, onMetaChange, isStillCurrent, reportHandlerError]);

    const { extraFiles, extraContents } = extras;
    const handleDownloadZip = useCallback(async () => {
        // Flush any pending edits before zipping so the zip matches what's saved.
        await flushNow().catch((e: unknown) => console.warn('[WebpagesPage] pre-zip persist failed', e));
        await downloadWebpageZip({ name: page.name, html, css, js, extraFiles, extraContents, framework: page.settings?.framework });
    }, [page.name, page.settings?.framework, html, css, js, extraFiles, extraContents, flushNow]);

    const visibleGroups = useMemo(
        () => orgGroups.filter(g => !user?.organizationId || g.organizationId === user.organizationId),
        [orgGroups, user?.organizationId],
    );
    const headerCounts = useHeaderCounts(page, sources, versionCount);

    return {
        pageId, page, isOwner, managed, tabs, sources, setSources, content: { html, css, js }, edits, guards, extras,
        fileActions, save, chat, idePaneRef, handleVersionsLoaded, handleRestoreVersion, publishing, handleRename,
        handleDownloadZip, visibleGroups, headerCounts,
    };
}

/** The page's own frame on the Page tab: the preview fills the window below the header and the tabs. */
const PREVIEW_FRAME = 'h-[calc(100dvh-13rem)] min-h-[420px] overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]';

type Editor = ReturnType<typeof useWebpageEditor>;

function viewModeOf(activeTab: string): WebpageViewMode {
    return activeTab === 'change' || activeTab === 'code' ? activeTab : 'view';
}

/** The tabs of a page being read: the page, its data, its versions (owner) and what uses it. */
function ViewTabs({ ed }: { ed: Editor }) {
    const { t } = useTranslation();
    const owner = ed.isOwner && !ed.managed;
    const items = [
        { id: 'preview', label: t('toolbox.webpages.view.tab_page', 'Page') },
        { id: 'data', label: t('webpages.tab.data', 'Data & links') },
        ...(owner ? [{ id: 'history', label: t('webpages.tab.history', 'History') }] : []),
        { id: 'usedby', label: t('webpages.tab.used_by', 'Used by') },
    ];
    return <Tabs items={items} value={ed.tabs.activeTab} onChange={ed.tabs.handleTab} label={t('toolbox.webpages.view.tabs_label', 'About this page')} idPrefix="webpage-view" />;
}

/** What sits under the header: the managed-page notice and the last error of a file action. */
function Notices({ ed }: { ed: Editor }) {
    const { error, setError } = ed.guards;
    return (
        <>
            {ed.managed ? <ManagedPartBanner managed={ed.managed} /> : null}
            {error ? <Banner tone="danger" message={error} onDismiss={() => setError(null)} /> : null}
        </>
    );
}

/**
 * WebpageEditorPage — one open webpage, in the Toolbox (Toolbox / Webpages /
 * name). Mounted by the shell with `key={loaded.webpage.id}`, so every page
 * gets a fresh instance: content state, chat engine, save discipline and the
 * page-scoped AbortController start from the loaded bundle and end at
 * unmount (the page-switch guard).
 *
 * Reading a page is an item page: the page itself, with Data & links,
 * History and Used by beside it. "Ask Bee to change it" puts the page beside
 * Bee's chat; ⋯ → Advanced → Edit code opens the code editor. Both fill the
 * window, with "Done" back to the page. Who can open it is the Share dialog.
 */
export default function WebpageEditorPage(props: WebpageEditorPageProps) {
    const { t } = useTranslation();
    const ed = useWebpageEditor(props);
    const { pageId, page, isOwner, publishing, save, fileActions } = ed;
    const { modelTiers = {}, selectedTier = 'fast', onTierChange, onClose, user } = props;
    const [dialog, setDialog] = useState<'share' | 'rename' | null>(null);
    // The hidden file input the ⋯ menu's "Add an image" drives.
    const uploadRef = useRef<HTMLInputElement | null>(null);
    const canEdit = isOwner && !ed.managed;
    const mode = viewModeOf(ed.tabs.activeTab);

    const header = (
        <>
            <WebpageViewHeader
                page={page}
                mode={mode}
                canEdit={canEdit}
                isOwner={isOwner}
                saveStatus={canEdit ? <SaveStatus saveState={save.saveState} lastSavedAt={save.lastSavedAt} onRetry={save.persist} size={11} /> : null}
                viewerExtras={!isOwner ? <ShareLinksMenu webpageId={pageId} webpageName={page.name} /> : null}
                onToolbox={props.onToolbox}
                onBack={onClose}
                onAskBee={() => ed.tabs.handleTab('change')}
                onDone={() => ed.tabs.handleTab('preview')}
                onShare={() => setDialog('share')}
                onPublishChanges={publishing.handlePublishAction}
                publishBusy={publishing.publishBusy}
                onRename={() => setDialog('rename')}
                onDuplicate={props.onDuplicate ? () => props.onDuplicate?.(pageId) : undefined}
                onDownloadZip={() => void ed.handleDownloadZip()}
                onAddImage={() => uploadRef.current?.click()}
                onEditCode={() => ed.tabs.handleTab('code')}
                onDelete={props.onDelete ? () => props.onDelete?.(page) : undefined}
            />
            <Notices ed={ed} />
        </>
    );
    const body = (
        <WebpageEditorBody
            activeTab={ed.tabs.activeTab} pageId={pageId} page={page} user={user} isOwner={isOwner} managed={ed.managed}
            content={ed.content} edits={ed.edits} sources={ed.sources} setSources={ed.setSources} visibleGroups={ed.visibleGroups}
            audience={{ onSetPersonal: publishing.handleSetPersonal, onSetEntireOrg: publishing.handleSetEntireOrg, onToggleGroup: publishing.handleToggleGroup }}
            onRestoreVersion={ed.handleRestoreVersion} onVersionsLoaded={ed.handleVersionsLoaded}
            extras={ed.extras} fileActions={fileActions} chat={ed.chat} save={save}
            tiers={{ modelTiers, selectedTier, onTierChange }}
            onTab={ed.tabs.handleTab} onDownloadZip={ed.handleDownloadZip} onShowInCode={ed.tabs.handleShowInCode}
            focusFile={ed.tabs.focusFile} idePaneRef={ed.idePaneRef}
        />
    );
    const extras = (
        <>
            <input
                ref={uploadRef} type="file" multiple className="[display:none]" data-testid="webpage-image-input"
                accept="image/*,.svg,.woff,.woff2,.ttf,.otf,.ico,.mp3,.mp4,.webm"
                onChange={(e) => {
                    Array.from(e.target.files || []).forEach(f => fileActions.handleAssetUpload(f, 'assets'));
                    e.target.value = '';
                }}
            />
            {dialog === 'share' && (
                <WebpageShareDialog open onClose={() => setDialog(null)} page={page} canManage={canEdit} orgGroups={ed.visibleGroups}
                    audience={{ onSetPersonal: publishing.handleSetPersonal, onSetEntireOrg: publishing.handleSetEntireOrg, onToggleGroup: publishing.handleToggleGroup }} />
            )}
            {dialog === 'rename' && <WebpageRenameDialog name={page.name || ''} onClose={() => setDialog(null)} onRename={(name) => void ed.handleRename(name)} />}
        </>
    );
    if (mode !== 'view') {
        return <EditorPage header={header}><div className="h-full" data-testid="webpage-view">{body}{extras}</div></EditorPage>;
    }
    return (
        <ItemPage header={header} tabs={<ViewTabs ed={ed} />}>
            <div data-testid="webpage-view" className={ed.tabs.activeTab === 'preview' ? PREVIEW_FRAME : undefined}>{body}</div>
            {extras}
        </ItemPage>
    );
}
