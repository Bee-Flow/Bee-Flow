import { useState } from 'react';
import { Code2, Copy, Globe, Loader2, Pencil, Trash2 } from 'lucide-react';
import { apiUrl } from '@/api/typedRequest';
import type { WebpageRow } from '@/api/webpageEditorTypes';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Card } from '@/ui/Card';
import { HomeChip } from '@/ui/HomeChip';
import { Menu, type MenuItem } from '@/ui/Menu';
import { cx, TEXT_XS } from '@/ui/cx';
import { visibilityOf } from '../webpageVisibility';
import { isSharedWebpage, webpageHome } from '../view/webpageHome';

export interface WebpageCardActions {
    onOpen: (id: string) => void;
    onEditCode?: (id: string) => void;
    onDuplicate?: (id: string) => void;
    onRename?: (row: WebpageRow) => void;
    onDelete?: (id: string) => void;
}

interface WebpageGalleryCardProps extends WebpageCardActions {
    webpage: WebpageRow;
    /** The reader made this page: rename, edit code and delete are theirs. */
    isOwner: boolean;
    /** This card's page is opening. */
    opening: boolean;
    /** Another card's page is opening: this one waits. */
    dimmed: boolean;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** The page's own rendered thumbnail when the server made one, else a calm tile with the webpage icon. */
function Preview({ webpage }: { webpage: WebpageRow }) {
    const sha = text(webpage.thumbnailSha);
    const [failed, setFailed] = useState(false);
    const src = sha && !failed
        // Cache-bust on the sha: a fresh thumbnail replaces a stale one, never long-lived stale bytes.
        ? apiUrl('GET /api/webpages/{id}/thumbnail', { params: { id: webpage.id }, query: { v: sha } })
        : null;
    return (
        <span className="block aspect-[16/10] w-full overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)]" aria-hidden="true">
            {src
                ? <img src={src} alt="" loading="lazy" className="size-full object-cover object-top" onError={() => setFailed(true)} data-testid="webpage-card-thumbnail" />
                : <span className="grid size-full place-items-center text-[var(--ui-text-subtle)]" data-testid="webpage-card-tile"><Globe className="size-8" strokeWidth={1.5} /></span>}
        </span>
    );
}

function menuItems(t: TranslateFn, p: WebpageGalleryCardProps): MenuItem[] {
    const id = p.webpage.id;
    const items: Array<MenuItem | false | undefined> = [
        p.isOwner && p.onRename && { id: 'rename', label: t('toolbox.webpages.view.rename', 'Rename'), icon: Pencil, onSelect: () => p.onRename?.(p.webpage) },
        p.onDuplicate && { id: 'duplicate', label: t('toolbox.webpages.view.duplicate', 'Duplicate'), icon: Copy, onSelect: () => p.onDuplicate?.(id) },
        p.isOwner && p.onEditCode && {
            id: 'code', label: t('toolbox.webpages.view.edit_code', 'Edit code'), icon: Code2, onSelect: () => p.onEditCode?.(id),
            group: t('toolbox.webpages.view.advanced', 'Advanced'),
        },
        p.isOwner && p.onDelete && { id: 'delete', label: t('toolbox.webpages.view.delete', 'Delete'), icon: Trash2, danger: true, onSelect: () => p.onDelete?.(id) },
    ];
    return items.filter((item): item is MenuItem => !!item);
}

/** Its home, only when someone besides the owner can open it; "Private" on every card says nothing. */
function Home({ webpage, t }: { webpage: WebpageRow; t: TranslateFn }) {
    if (!isSharedWebpage(webpage)) return null;
    const home = webpageHome(webpage);
    if (visibilityOf(webpage).isPublic && home.kind === 'private') {
        return <HomeChip home={{ kind: 'people', count: 0 }} label={t('toolbox.webpages.home.public_link', 'Anyone with the link')} />;
    }
    return <HomeChip home={home} />;
}

/**
 * One webpage in the Toolbox gallery (ui/Card): its preview, its name, one
 * line of what it is for, where it lives when it is shared, and when it last
 * changed. The whole card opens the page; the ⋯ menu holds the rest.
 */
export default function WebpageGalleryCard(props: WebpageGalleryCardProps) {
    const { t } = useTranslation();
    const { day } = useLocaleFormat();
    const { webpage, opening, dimmed } = props;
    const items = menuItems(t, props);
    const updated = day(text(webpage.updatedAt) || null);
    return (
        <div
            data-testid="webpage-card"
            aria-busy={opening}
            className={cx('group/card relative flex', dimmed && !opening && 'opacity-60')}
        >
            {items.length > 0 && (
                <div className="absolute right-6 top-6 z-10 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)] opacity-0 group-hover/card:opacity-100 focus-within:opacity-100">
                    <Menu items={items} label={t('toolbox.webpages.card.more', 'More for {name}', { name: webpage.name })} />
                </div>
            )}
            <Card
                title={webpage.name || t('toolbox.webpages.view.untitled', 'Untitled page')}
                description={text(webpage.tagline) || text(webpage.description) || undefined}
                media={<Preview webpage={webpage} />}
                onSelect={() => { if (!dimmed && !opening) props.onOpen(webpage.id); }}
                footer={(
                    <>
                        <Home webpage={webpage} t={t} />
                        {updated && <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{t('toolbox.webpages.card.updated', 'Changed {date}', { date: updated })}</span>}
                        {opening && <Loader2 className="size-3.5 animate-spin text-[var(--ui-text-muted)]" aria-label={t('webpages.card.opening', 'Opening…')} />}
                    </>
                )}
            />
        </div>
    );
}
