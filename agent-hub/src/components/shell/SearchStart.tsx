// What the search shows around its results: the places of the menu a query names ("Go to", above the results), and
// before anything is typed what this person opened last, where they go most and what they searched for.
import { Clock, History, Search } from 'lucide-react';
import type { TranslateFn } from '../../hooks/useTranslation';
import { groupOfRow } from './searchGroups';
import type { SearchPlace } from './searchPlaces';
import type { RecentItem } from './searchRecents';

const HEADING = 'px-3 pb-1 pt-2 text-[length:var(--ui-text-xs)] font-semibold text-[var(--ui-text-subtle)]';
const ROW = 'flex h-9 w-full items-center gap-3 rounded-[var(--ui-radius-md)] px-3 text-left text-[length:var(--ui-text-md)] text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';

/**
 * Places of the menu. Above the results they are part of the keyboard order (`selectedIdx`, `onHover`); at the
 * start they are plain buttons.
 */
export function PlaceRows({ t, places, selectedIdx = -1, onGo, onHover }: {
    t: TranslateFn; places: readonly SearchPlace[]; selectedIdx?: number;
    onGo: (place: SearchPlace) => void; onHover?: (idx: number) => void;
}) {
    if (places.length === 0) return null;
    return (
        <div className="px-2 pt-2" role="group" aria-label={t('search.jump_to', 'Go to')} data-testid="search-jump">
            <div className={HEADING}>{t('search.jump_to', 'Go to')}</div>
            {places.map((place, idx) => (
                <button key={place.id} type="button" onClick={() => onGo(place)} onMouseEnter={onHover ? () => onHover(idx) : undefined}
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

/** What this person opened from the search before, newest first: one click back to it. */
function RecentItems({ t, items, onOpen }: { t: TranslateFn; items: readonly RecentItem[]; onOpen: (item: RecentItem) => void }) {
    if (items.length === 0) return null;
    return (
        <div className="px-2 pt-2" role="group" aria-label={t('search.recent_items', 'Recently opened')} data-testid="search-recent-items">
            <div className={`${HEADING} flex items-center gap-2`}><History className="size-3.5" aria-hidden="true" />{t('search.recent_items', 'Recently opened')}</div>
            {items.map((item) => {
                const group = groupOfRow(item.kind, item.hit);
                const Icon = group?.Icon ?? Search;
                return (
                    <button key={`${item.kind}-${item.hit.id}`} type="button" onClick={() => onOpen(item)} className={ROW} data-testid={`search-recent-item-${item.hit.id}`}>
                        <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{item.hit.name || t('search.untitled', 'Untitled')}</span>
                        {group && <span className="shrink-0 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{t(group.labelKey, group.label)}</span>}
                    </button>
                );
            })}
        </div>
    );
}

function RecentSearches({ t, recent, onPick }: { t: TranslateFn; recent: string[]; onPick: (term: string) => void }) {
    if (recent.length === 0) return <div className="h-2" />;
    return (
        <div className="px-5 py-4">
            <div className="flex items-center gap-2 mb-3">
                <Clock className="w-3.5 h-3.5 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                <span className="text-[length:var(--ui-text-xs)] font-semibold text-[var(--ui-text-subtle)]">{t('search.recent', 'Recent searches')}</span>
            </div>
            <div className="flex flex-wrap gap-2">
                {recent.map(term => (
                    <button key={term} type="button" onClick={() => onPick(term)}
                        className="inline-flex items-center gap-1.5 px-3 h-7 rounded-full bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)] text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition-colors">
                        <Search className="w-3 h-3 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                        {term}
                    </button>
                ))}
            </div>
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
            <RecentItems t={t} items={items} onOpen={onOpenItem} />
            <PlaceRows t={t} places={places} onGo={onGo} />
            <RecentSearches t={t} recent={recent} onPick={onPickTerm} />
        </>
    );
}
