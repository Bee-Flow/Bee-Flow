// The pictures of the chat in the Files overview: small square thumbnails with the name under each. A click opens
// the chat's image viewer at that picture (it steps through all of them and downloads each).
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { NameMatch } from '@/components/files/fileParts';
import { rowTarget } from '@/components/files/rowKeys';
import type { ChatImageItem } from './chatFileList';

/** The name a picture is listed under: its own file name, else "Picture 3". */
export function pictureName(item: ChatImageItem, index: number, t: ReturnType<typeof useTranslation>['t']): string {
    return item.name || t('chat_sources.picture', 'Picture {number}', { number: index + 1 });
}

export default function ImageTiles({ items, query, onOpen }: { items: ReadonlyArray<{ item: ChatImageItem; name: string; at: number }>; query: string; onOpen: (at: number) => void }) {
    const { t } = useTranslation();
    return (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="file-images">
            {items.map(({ item, name, at }) => (
                <li key={item.id} className="min-w-0">
                    <button type="button" {...rowTarget} onClick={() => onOpen(at)} title={name}
                        aria-label={t('chat_sources.open_picture', 'Open {name}', { name })}
                        className={cx('group flex w-full min-w-0 flex-col gap-1 rounded-[var(--ui-radius-md)] p-1 text-left hover:bg-[var(--ui-bg-subtle)]', FOCUS_RING)}>
                        <img src={item.src} alt="" loading="lazy" className="aspect-square w-full rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] object-contain p-1" />
                        <span className={cx('block w-full truncate text-[var(--ui-text-muted)] group-hover:text-[var(--ui-text)]', TEXT_XS)}><NameMatch name={name} query={query} /></span>
                    </button>
                </li>
            ))}
        </ul>
    );
}
