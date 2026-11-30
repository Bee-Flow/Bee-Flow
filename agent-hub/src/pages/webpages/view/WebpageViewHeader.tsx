import type React from 'react';
import { Check, Code2, Copy, Download, ImagePlus, Pencil, Share2, Sparkles, Trash2, UploadCloud } from 'lucide-react';
import type { WebpageRow } from '@/api/webpageEditorTypes';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { HomeChip } from '@/ui/HomeChip';
import { Menu, type MenuItem } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { visibilityOf } from '../webpageVisibility';
import { isSharedWebpage, webpageHome } from './webpageHome';

/** How an open page is shown: read it, change it with Bee, or edit its code (builders). */
export type WebpageViewMode = 'view' | 'change' | 'code';

interface WebpageViewActions {
    onToolbox?: () => void;
    onBack?: () => void;
    onAskBee?: () => void;
    onDone?: () => void;
    onShare?: () => void;
    onPublishChanges?: () => void;
    publishBusy?: boolean;
    onRename?: () => void;
    onDuplicate?: () => void;
    onDownloadZip?: () => void;
    onAddImage?: () => void;
    onEditCode?: () => void;
    onDelete?: () => void;
}

interface WebpageViewHeaderProps extends WebpageViewActions {
    page: WebpageRow;
    mode: WebpageViewMode;
    /** The owner, on a page no Solution manages: the one who may change it. */
    canEdit: boolean;
    isOwner: boolean;
    /** The save state, right after the title, while the page can be written. */
    saveStatus?: React.ReactNode;
    /** What a reader gets instead of Share (the share links they may hand on). */
    viewerExtras?: React.ReactNode;
}

/** The ⋯ menu: everything that is not the one thing you came to do. */
function moreItems(t: TranslateFn, p: WebpageViewHeaderProps): MenuItem[] {
    const items: Array<MenuItem | false | undefined> = [
        p.canEdit && p.onRename && { id: 'rename', label: t('toolbox.webpages.view.rename', 'Rename'), icon: Pencil, onSelect: p.onRename },
        p.onDuplicate && { id: 'duplicate', label: t('toolbox.webpages.view.duplicate', 'Duplicate'), icon: Copy, onSelect: p.onDuplicate },
        p.onDownloadZip && { id: 'zip', label: t('toolbox.webpages.view.download_zip', 'Download as ZIP'), icon: Download, onSelect: p.onDownloadZip },
        p.canEdit && p.onAddImage && { id: 'image', label: t('toolbox.webpages.view.add_image', 'Add an image'), icon: ImagePlus, onSelect: p.onAddImage },
        // The builder's door: the code itself, under Advanced, so nobody lands in it by accident.
        p.canEdit && p.onEditCode && p.mode !== 'code' && {
            id: 'code', label: t('toolbox.webpages.view.edit_code', 'Edit code'), icon: Code2, onSelect: p.onEditCode,
            group: t('toolbox.webpages.view.advanced', 'Advanced'),
        },
        p.isOwner && p.onDelete && { id: 'delete', label: t('toolbox.webpages.view.delete', 'Delete'), icon: Trash2, danger: true, onSelect: p.onDelete },
    ];
    return items.filter((item): item is MenuItem => !!item);
}

function homeOf(t: TranslateFn, page: WebpageRow, onShare?: () => void) {
    if (!isSharedWebpage(page)) return undefined;
    const { isPublic } = visibilityOf(page);
    const home = webpageHome(page);
    // A live public link is the widest audience there is, whatever the audience setting says.
    if (isPublic && home.kind === 'private') {
        return <HomeChip home={{ kind: 'people', count: 0 }} label={t('toolbox.webpages.home.public_link', 'Anyone with the link')} onClick={onShare} />;
    }
    return <HomeChip home={home} onClick={onShare} />;
}

function primaryOf(t: TranslateFn, p: WebpageViewHeaderProps) {
    if (p.mode !== 'view') {
        return <Button variant="primary" size="sm" icon={Check} onClick={p.onDone}>{t('toolbox.webpages.view.done', 'Done')}</Button>;
    }
    if (!p.canEdit || !p.onAskBee) return undefined;
    return <Button variant="primary" size="sm" icon={Sparkles} onClick={p.onAskBee}>{t('toolbox.webpages.view.ask_bee', 'Ask Bee to change it')}</Button>;
}

function secondaryOf(t: TranslateFn, p: WebpageViewHeaderProps) {
    if (!p.isOwner) return p.viewerExtras ?? undefined;
    return (
        <>
            {p.page.isPublished && p.canEdit && p.onPublishChanges && (
                <Button variant="secondary" size="sm" icon={UploadCloud} busy={p.publishBusy} onClick={p.onPublishChanges}
                    title={t('toolbox.webpages.view.publish_changes_hint', 'Show your latest version to the people who can open this page')}>
                    {t('toolbox.webpages.view.publish_changes', 'Publish changes')}
                </Button>
            )}
            {p.onShare && <Button variant="secondary" size="sm" icon={Share2} onClick={p.onShare}>{t('toolbox.webpages.view.share', 'Share')}</Button>}
        </>
    );
}

/**
 * The header of one open webpage (ui/PageHeader): Toolbox / Webpages / the
 * page's name, its home when it is shared, one primary action and the ⋯ menu.
 *
 * The primary is "Ask Bee to change it": a page is changed by asking, in the
 * chat beside the preview. A builder keeps the code editor, under ⋯ →
 * Advanced. While changing (or editing code) the primary is "Done", back to
 * the page.
 */
export default function WebpageViewHeader(props: WebpageViewHeaderProps) {
    const { t } = useTranslation();
    const items = moreItems(t, props);
    return (
        <PageHeader
            title={props.page.name || t('toolbox.webpages.view.untitled', 'Untitled page')}
            crumbs={[
                // Apps / Webpages / name in Apps; in Studio (no onToolbox) Webpages / name.
                ...(props.onToolbox ? [{ label: t('toolbox.title', 'Apps'), onClick: props.onToolbox }] : []),
                { label: t('toolbox.tab.webpages', 'Webpages'), onClick: props.onBack },
            ]}
            home={homeOf(t, props.page, props.isOwner ? props.onShare : undefined)}
            titleAction={props.saveStatus}
            primary={primaryOf(t, props)}
            secondary={secondaryOf(t, props)}
            more={items.length > 0 ? <Menu items={items} /> : undefined}
        />
    );
}
