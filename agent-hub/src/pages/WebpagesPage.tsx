import { Globe } from 'lucide-react';
import { useCallback, useState } from 'react';
import WebpageDeleteDialog from './webpages/WebpageDeleteDialog';
import WebpageEditorPage from './webpages/WebpageEditorPage';
import WebpagesGallery, { type WebpagesFrame } from './webpages/gallery/WebpagesGallery';
import WebpageRenameDialog from './webpages/view/WebpageRenameDialog';
import { NEW_WEBPAGE_ID, useOpenWebpage } from './webpages/hooks/useOpenWebpage';
import { useWebpageRows } from './webpages/hooks/useWebpageRows';
import { useOrgGroupsQuery, type OrgGroup } from '../api/queries/orgGroups';
import { useConfigChatModels } from '../api/queries/configModels';
import type { WebpageRow } from '../api/webpageEditorTypes';
import { useCan } from '../components/licensing/Gate';
import { RequireTier } from '../components/licensing/LicenseContext';
import useTranslation from '../hooks/useTranslation';
import { EmptyState } from '@/ui/EmptyState';

/**
 * WebpagesPage — the Toolbox's Webpages tab and the page it opens.
 *
 * Owns what outlives one open page: the gallery rows, the build / duplicate /
 * delete / rename requests, the chat model tier and the org groups. Opening a
 * page fetches its whole bundle first (useOpenWebpage) and only then swaps the
 * gallery for `<WebpageEditorPage key={id}>`, so the editor always mounts on
 * complete, saved content and the card keeps its spinner until the page is
 * really there.
 *
 * A page is made only by describing it: the gallery's describe box builds it
 * with Bee, and it opens beside Bee's chat with the brief as its first message.
 */
interface WebpagesPageProps {
    user?: { id: string; organizationId: string } | null;
    initialWebpageId?: string | null;
    onWebpageChange?: (id: string | null) => void;
    /** Back to the Toolbox (the first crumb of an open page). */
    onToolbox?: () => void;
    /** May make webpages (use_webpages). Without it: the pages shared with you, nothing to make. */
    canCreate?: boolean;
    /** Puts the gallery in the Toolbox, under its tabs. */
    frame?: WebpagesFrame;
    /** @deprecated kept for the Studio registry's props; the page has one look everywhere. */
    embedded?: boolean;
    /**
     * Apps (Tom, 2026-11-29): open only. No describe box, no rename, code, duplicate or delete, and an open page is
     * read like anyone else's; making and changing webpages is Studio's.
     */
    viewOnly?: boolean;
}

const EMPTY_MODEL_TIERS: {} = {};
const NO_GROUPS: OrgGroup[] = [];

function Disabled() {
    const { t } = useTranslation();
    return (
        <EmptyState
            icon={Globe}
            message={t('webpages.disabled_title', 'Webpages disabled')}
            note={t('webpages.disabled_text', "Webpages isn't enabled for your account. Ask an admin to enable Webpages for your organization, and verify your plan includes it.")}
        />
    );
}

/** The ways to change a page, or none in Apps (viewOnly): making and changing webpages is Studio's. */
function changeActions<A extends object>(viewOnly: boolean, actions: A): Partial<A> {
    return viewOnly ? {} : actions;
}

function WebpagesPageInner({ user, initialWebpageId, onWebpageChange, onToolbox, canCreate: mayCreate = true, frame, viewOnly = false }: WebpagesPageProps) {
    const canCreate = mayCreate && !viewOnly;
    // The SAME entitlements snapshot the server's requireCapability('webpages') enforces.
    const canUseWebpages = useCan('webpages');
    const { t } = useTranslation();
    const orgGroups = useOrgGroupsQuery().data ?? NO_GROUPS;
    const [selectedTier, setSelectedTier] = useState('fast');
    const modelTiers = useConfigChatModels().data ?? EMPTY_MODEL_TIERS;
    const rows = useWebpageRows({ enabled: canUseWebpages, t });
    const open = useOpenWebpage({
        initialWebpageId, onWebpageChange, setError: rows.setError,
        cannotOpen: t('toolbox.webpages.open_failed', 'This webpage could not be opened. It may have been deleted, or it is not shared with you.'),
    });
    const { loadWebpage } = open;
    const userId = user?.id || null;

    /** Build with Bee, then open the new page beside the chat, which sends the brief. */
    const buildRow = rows.build;
    const build = useCallback(async (arg: Parameters<typeof buildRow>[0]) => {
        const built = await buildRow(arg);
        await loadWebpage(built.webpage.id, { mode: 'change', seedPrompt: built.prompt });
    }, [buildRow, loadWebpage]);

    // Delete goes through WebpageDeleteDialog: it says what uses the page before anything is removed.
    const [pendingDelete, setPendingDelete] = useState<WebpageRow | null>(null);
    const [renaming, setRenaming] = useState<WebpageRow | null>(null);
    const requestDelete = (id: string) => {
        const row = rows.webpages.find(w => w.id === id);
        if (row) setPendingDelete(row);
    };
    const handleDeleted = (id: string) => {
        setPendingDelete(null);
        rows.removeRow(id);
        open.forget(id);
    };

    if (!canUseWebpages) return <Disabled />;

    const dialogs = (
        <>
            {pendingDelete && (
                <WebpageDeleteDialog webpage={pendingDelete} currentUserId={userId} onClose={() => setPendingDelete(null)} onDeleted={handleDeleted} />
            )}
            {renaming && <WebpageRenameDialog name={renaming.name || ''} onClose={() => setRenaming(null)} onRename={(name) => void rows.rename(renaming.id, name)} />}
        </>
    );

    if (!open.loaded) {
        return (
            <>
                {dialogs}
                <WebpagesGallery
                    webpages={rows.webpages}
                    loading={rows.loading}
                    loadingWebpageId={open.loadingWebpageId}
                    error={rows.error}
                    onDismissError={() => rows.setError(null)}
                    currentUserId={userId}
                    canCreate={canCreate}
                    makesInStudio={viewOnly && mayCreate}
                    onBuild={build}
                    building={rows.building}
                    onOpen={(id) => void loadWebpage(id)}
                    {...changeActions(viewOnly, {
                        onEditCode: (id: string) => void loadWebpage(id, { mode: 'code' }),
                        onDuplicate: (id: string) => void rows.clone(id),
                        onRename: setRenaming,
                        onDelete: requestDelete,
                    })}
                    focusDescribe={initialWebpageId === NEW_WEBPAGE_ID}
                    frame={frame}
                />
            </>
        );
    }

    return (
        <>
            {dialogs}
            <WebpageEditorPage
                key={open.loaded.webpage.id}
                loaded={open.loaded}
                user={user}
                orgGroups={orgGroups}
                modelTiers={modelTiers}
                selectedTier={selectedTier}
                onTierChange={setSelectedTier}
                initialMode={open.opened.mode}
                seedPrompt={open.opened.seedPrompt}
                onClose={open.close}
                onToolbox={onToolbox}
                onDuplicate={canCreate ? (id) => void rows.clone(id) : undefined}
                {...changeActions(viewOnly, { onDelete: (page: WebpageRow) => setPendingDelete(page) })}
                onSaved={(id) => rows.patchRow(id, { updatedAt: new Date().toISOString() })}
                onMetaChange={rows.patchRow}
                flushRef={open.flushRef}
                viewOnly={viewOnly}
            />
        </>
    );
}

// Licence-gated wrapper: a session without the webpages feature sees the
// upgrade panel instead of a page that would 403 on every /api/webpages call.
export default function WebpagesPage(props: WebpagesPageProps) {
    return (
        <RequireTier feature="webpages">
            <WebpagesPageInner {...props} />
        </RequireTier>
    );
}
