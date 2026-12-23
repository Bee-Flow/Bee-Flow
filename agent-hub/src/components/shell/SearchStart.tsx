// What the search shows around its results: the places of the menu a query names ("Go to", above the results), and
// before anything is typed what this person opened last, where they go most and what they searched for.
import type { TranslateFn } from '../../hooks/useTranslation';
import { SearchContent } from './SearchContent';
import { HEADING, ROW } from './searchStyles';
import type { SearchPlace } from './searchPlaces';
import type { RecentItem } from './searchRecents';

/**
 * Places of the menu. Above the results they are part of the keyboard order (`selectedIdx`, `onHover`); at the
 * start they are plain buttons.
 */
export function PlaceRows({ t, places, optionPrefix, selectedIdx = -1, onGo, onHover }: {
    t: TranslateFn; places: readonly SearchPlace[]; optionPrefix?: string; selectedIdx?: number;
    onGo: (place: SearchPlace) => void; onHover?: (idx: number) => void;
}) {
    if (places.length === 0) return null;
    return (
        <div className="px-2 pt-2" role="group" aria-label={t('search.jump_to', 'Go to')} data-testid="search-jump">
            <div className={HEADING}>{t('search.jump_to', 'Go to')}</div>
            {places.map((place, idx) => (
                <button key={place.id} type="button" onClick={() => onGo(place)} onMouseEnter={onHover ? () => onHover(idx) : undefined}
                    id={optionPrefix && optionPrefix + idx} role={optionPrefix ? 'option' : undefined}
                    aria-selected={optionPrefix ? idx === selectedIdx : undefined}
                    data-testid={`search-jump-${place.id}`} data-place-idx={idx} data-selected={idx === selectedIdx || undefined}
                    className={`${ROW} ${idx === selectedIdx ? 'bg-[var(--ui-bg-selected)]' : ''}`}>
                    <place.Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{place.label}</span>
                    {place.where && <span className="shrink-0 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{place.where}</span>}
                </button>
            ))}
        </div>
    );
}

/** Before anything is typed: what you opened last, where to go, what you searched for. */
export function SearchStart({ t, items, places, recent, onOpenItem, onGo, onPickTerm }: {
    t: TranslateFn; items: readonly RecentItem[]; places: readonly SearchPlace[]; recent: string[];
    onOpenItem: (item: RecentItem) => void; onGo: (place: SearchPlace) => void; onPickTerm: (term: string) => void;
}) {
    return (
        <>
            {items.length > 0 && <SearchContent mode="recent" t={t} items={items} onOpen={onOpenItem} />}
            <PlaceRows t={t} places={places} onGo={onGo} />
            {recent.length ? <SearchContent mode="terms" t={t} recent={recent} onPick={onPickTerm} /> : <div className="h-2" />}
        </>
    );
}
