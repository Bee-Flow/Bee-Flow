// What the editor bar opens, the same for every kind of document: the home
// chip (who can open the document, in the one Share dialog, with its move to
// or out of a project), Share (the owner's audience: private, some people or
// groups, the whole organisation), Rename and "Move to a project" (the filing
// that used to be "Save in project" on the fill-in form) from the three-dot
// menu, and "Ask Bee" for a page: the page beside a new chat, where Bee reads
// it and proposes changes.

import { FolderInput, PencilLine, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useProjectQuery } from '@/api/queries/projects';
import SaveToProject from '@/components/documents/fill/SaveToProject';
import ItemHomeControl, { type HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { HomeChip } from '@/ui/HomeChip';
import { useSessionUser, type StudioDocument } from '../documentQueries';
import DocumentSharingDialog from '../library/DocumentSharingDialog';
import { homeOf, type EditorBarProps, type EditorMenuItem } from './EditorBar';
import { useAudiencePeople } from './useAudiencePeople';

type ShareDoc = Pick<StudioDocument, 'id' | 'name' | 'docType' | 'userId' | 'sharing' | 'projectId'>;

/** The document changed where it lives or who can open it: the open editor and the library read it again. */
function announceUpdate(id: string) {
    window.dispatchEvent(new CustomEvent('beeflow:document-updated', { detail: { id } }));
}

/**
 * The home chip of an open document. For its owner and inside a project it opens the one Share dialog: who
 * can open the document (by name, for one shared with some people or groups), its audience (`onEditAudience`)
 * and its move ("Move to project…" is the document's own filing, `onMove`). A reader of somebody else's
 * document outside a project sees where it lives as a label.
 */
function DocumentHome({ doc, currentUserId, onMove, onEditAudience }: {
    doc: ShareDoc; currentUserId: string | null; onMove?: () => void; onEditAudience: () => void;
}) {
    const { t } = useTranslation();
    const [overlay, setOverlay] = useState<HomeOverlay>(null);
    const owner = !!currentUserId && doc.userId === currentUserId;
    const projectId = doc.projectId || null;
    const project = useProjectQuery(projectId);
    const projectName = project.data?.name || t('doc_redesign.home.project', 'In a project');
    const listed = owner && !projectId && overlay === 'share';
    const me = useSessionUser(listed).data;
    const people = useAudiencePeople(doc, { id: currentUserId, name: me?.name }, listed);
    const home = homeOf(doc, projectName);
    if (!owner && !projectId) return <HomeChip home={home} />;
    return (
        <ItemHomeControl
            kind="document" id={doc.id} name={doc.name}
            project={projectId ? { id: projectId, name: projectName } : null}
            isOwner={owner} me={currentUserId} meName={me?.name}
            home={home} people={people}
            onMove={onMove} onEditAudience={onEditAudience}
            overlay={overlay} onOverlayChange={setOverlay}
            onChanged={() => announceUpdate(doc.id)}
        />
    );
}

/** Share's tooltip: who can open the document now, or why this reader cannot change that. */
function shareHint(t: ReturnType<typeof useTranslation>['t'], audience: string, owner: boolean): string {
    if (!owner) return t('doc_redesign.bar.share_owner_only', 'Only the owner can change who can open this');
    if (audience === 'organisation') return t('doc_members.share_state_organisation', 'Everyone in your organisation can open it');
    if (audience === 'restricted') return t('doc_members.share_state_restricted', 'Shared with some people');
    return t('doc_members.share_state_private', 'Private: only you can open it');
}

/** Share and the home chip of the bar, and the owner's audience dialog both lead to. `onMove` is the document's own filing. */
export function useEditorShare(doc: ShareDoc, currentUserId: string | null, onMove?: () => void) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const owner = !!currentUserId && doc.userId === currentUserId;
    const bar: Pick<EditorBarProps, 'home' | 'share'> = {
        home: <DocumentHome doc={doc} currentUserId={currentUserId} onMove={onMove} onEditAudience={() => setOpen(true)} />,
        share: { onClick: () => setOpen(true), disabled: !owner, hint: shareHint(t, doc.sharing?.audience || 'private', owner) },
    };
    const dialog = open && owner
        ? <DocumentSharingDialog row={{ id: doc.id, name: doc.name, docType: doc.docType, userId: doc.userId }} onClose={() => setOpen(false)} />
        : null;
    return { bar, dialog };
}

/** "Rename" in the three-dot menu: the name is the header's title, no longer a text field in the bar. */
export function useRenameItem(name: string, canRename: boolean, onRename: (name: string) => unknown) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState<string | null>(null);
    const item: EditorMenuItem | null = canRename
        ? { id: 'rename', label: t('doc_redesign.menu.rename', 'Rename'), icon: PencilLine, onSelect: () => setDraft(name) }
        : null;
    const save = () => {
        const next = (draft || '').trim();
        setDraft(null);
        if (next && next !== name) void Promise.resolve(onRename(next));
    };
    const dialog = (
        <Dialog open={draft !== null} onClose={() => setDraft(null)} title={t('doc_redesign.rename.title', 'Rename')}
            primary={{ label: t('doc_redesign.rename.save', 'Save'), onClick: save, disabled: !(draft || '').trim() }}>
            <label className="flex flex-col gap-1.5">
                <span className="text-[var(--ui-text-muted)]">{t('documents.name', 'Document name')}</span>
                <input value={draft ?? ''} onChange={(e) => setDraft(e.target.value)} maxLength={200} data-testid="rename-input"
                    onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
                    className="h-[var(--ui-height-control)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]" />
            </label>
        </Dialog>
    );
    return { item, dialog };
}

/**
 * "Move to a project" (a person's own document) or "Put in a folder" (a project's document) in the
 * three-dot menu: the filing the fill-in form offered as "Save in project". The home chip says where
 * the document is; this is how it moves, from the menu and from the chip's Share dialog (`open`).
 */
export function useFilingItem(doc: ShareDoc & { editable?: boolean }, currentUserId: string | null, onFiled?: () => void) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const inProject = !!doc.projectId;
    const may = inProject ? doc.editable !== false : !!currentUserId && doc.userId === currentUserId;
    const label = inProject ? t('doc_redesign.menu.folder', 'Put in a project folder') : t('doc_redesign.menu.move_to_project', 'Move to a project');
    const icon: LucideIcon = FolderInput;
    const ask = may ? () => setOpen(true) : undefined;
    const item: EditorMenuItem | null = ask ? { id: 'filing', label, icon, onSelect: ask } : null;
    const dialog = (
        <Dialog open={open} onClose={() => setOpen(false)} title={label} cancelLabel={t('doc_redesign.filing.done', 'Done')}>
            <SaveToProject documentId={doc.id} projectId={doc.projectId ?? null}
                onFiled={() => { announceUpdate(doc.id); onFiled?.(); }} />
        </Dialog>
    );
    return { item, dialog, open: ask };
}

/** How many animation frames "Ask Bee" waits for the chat to be there to take the page beside it. */
const ASK_FRAMES = 120;

/**
 * Ask Bee about a page: open a new chat with the page in the panel beside it (the chat shell takes the
 * `beeflow:open-document-side` event once it is there). Beside a chat already, the composer gets the
 * focus. On a phone, where no panel fits, the new chat opens and the page stays one tap away in Documents.
 */
export function askBeeBeside(documentId: string, isPanel: boolean): void {
    if (isPanel) {
        document.querySelector<HTMLElement>('[data-testid="composer-column"] textarea')?.focus();
        return;
    }
    window.history.pushState({ page: 'chat' }, '', '/app');
    window.dispatchEvent(new PopStateEvent('popstate', { state: { page: 'chat' } }));
    let frames = 0;
    const offer = () => {
        const evt = new CustomEvent('beeflow:open-document-side', { detail: { id: documentId, href: `/app/studio/documents/${documentId}` }, cancelable: true });
        const claimed = !window.dispatchEvent(evt);
        frames += 1;
        if (!claimed && frames < ASK_FRAMES && typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(offer);
    };
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(offer);
}
