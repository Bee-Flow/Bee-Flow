// The list beside a row of the menu that holds many things (Apps, Forms, Webpages, Meetings): a field to search by
// name, the things themselves (a click opens one), and on each a pin that keeps that one thing in the menu. The
// place's own page is one click away at the foot.
import { Pin, PinOff, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNewestMeetingsQuery } from '@/api/queries/meetingLibrary';
import type { MorePlace } from '@/authedApp/morePlaces';
import type { NamedThing } from '@/authedApp/useMoreAccess';
import { MAIN_ID } from '@/ui/SkipLink';
import NavLink from '../NavLink';
import type { MenuLeaf } from './menuLayout';
import { PLACE_THING, THING_PAGE, nameOfThing, type ListPlaceId, type MenuSources } from './menuView';
import { putBeside, useDismiss, useHandBack } from './sidePanel';
import { ROW_IDLE } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

export interface PlaceListPanelProps {
    t: Translate;
    /** The place whose things are listed. */
    place: MorePlace;
    list: ListPlaceId;
    lists: MenuSources['lists'];
    /** The row the panel opens beside. */
    anchor: RefObject<HTMLElement | null>;
    close: () => void;
    onNavigate: (page: string) => void;
    isKept: (leaf: Pick<MenuLeaf, 'kind' | 'id'>) => boolean;
    onKeep: (leaf: MenuLeaf) => void;
    onRemove: (leaf: Pick<MenuLeaf, 'kind' | 'id'>) => void;
}

/** The things of the place: the lists the menu already holds, or (meetings) the newest ones, read when the panel opens. Null while unknown. */
function useThings(list: ListPlaceId, lists: MenuSources['lists']): readonly NamedThing[] | null {
    const meetings = useNewestMeetingsQuery(list === 'meetings');
    if (list === 'meetings') return meetings.data ?? (meetings.isError ? [] : null);
    return lists[list];
}

/** The rows whose name or description holds the words typed; a name that starts with them first. */
export function matchingThings(things: readonly NamedThing[], query: string): NamedThing[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [...things];
    const hits = things.filter((thing) => `${nameOfThing(thing)} ${thing.description || ''}`.toLowerCase().includes(needle));
    const starts = (thing: NamedThing) => (nameOfThing(thing).toLowerCase().startsWith(needle) ? 0 : 1);
    return hits.sort((a, b) => starts(a) - starts(b));
}

function ThingRow({ t, thing, place, kept, onOpen, onToggle }: { t: Translate; thing: NamedThing; place: MorePlace; kept: boolean; onOpen: () => void; onToggle: () => void }) {
    const { Icon } = place;
    const name = nameOfThing(thing);
    const pinLabel = (kept ? t('more_menu.unpin', 'Remove {name} from the menu') : t('more_menu.pin', 'Keep {name} in the menu')).replace('{name}', name);
    const PinIcon = kept ? PinOff : Pin;
    return (
        <li className={`group flex items-center gap-1 rounded-[var(--ui-radius-md)] pr-1.5 ${ROW_IDLE}`}>
            <button type="button" onClick={onOpen} data-testid={`menu-list-open-${thing.id}`}
                className="flex min-w-0 flex-1 items-start gap-2.5 rounded-[var(--ui-radius-md)] px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]">
                <Icon className="mt-px size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[length:var(--ui-text-md)] leading-5 text-[var(--ui-text)]">{name}</span>
                    {thing.description && <span className="block truncate text-[length:var(--ui-text-xs)] leading-4 text-[var(--ui-text-muted)]">{thing.description}</span>}
                </span>
            </button>
            <button type="button" onClick={onToggle} aria-label={pinLabel} title={pinLabel} aria-pressed={kept} data-testid={`menu-list-pin-${thing.id}`}
                className={`grid size-7 shrink-0 place-items-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] pointer-coarse:opacity-100 ${kept ? '' : 'opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100'}`}>
                <PinIcon className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
        </li>
    );
}

export default function PlaceListPanel({ t, place, list, lists, anchor, close, onNavigate, isKept, onKeep, onRemove }: PlaceListPanelProps) {
    const ref = useRef<HTMLDivElement>(null);
    const field = useRef<HTMLInputElement>(null);
    const [query, setQuery] = useState('');
    const things = useThings(list, lists);
    const shown = useMemo(() => (things ? matchingThings(things, query) : []), [things, query]);
    const kind = PLACE_THING[list];
    useDismiss(ref, anchor, close);
    useHandBack(ref, anchor, close);
    useLayoutEffect(() => {
        const panel = ref.current;
        const row = anchor.current;
        if (!panel || !row) return undefined;
        // Beside the whole row of the menu, not only the name in it.
        const keepBeside = () => putBeside(panel, row.closest<HTMLElement>('[data-menu-row]') ?? row);
        keepBeside();
        window.addEventListener('resize', keepBeside);
        return () => window.removeEventListener('resize', keepBeside);
    }, [anchor]);
    // Typing searches at once.
    useEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
    // The page that opens takes the focus (its main), not the panel that is gone.
    const open = (page: string) => {
        close();
        onNavigate(page);
        requestAnimationFrame(() => document.getElementById(MAIN_ID)?.focus());
    };
    const note = (text: string) => <p className="m-0 px-2.5 py-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" role="status">{text}</p>;
    return createPortal(
        <div
            ref={ref}
            role="group"
            aria-label={place.label}
            data-testid={`menu-list-${list}`}
            data-surface="opaque"
            // One height whatever the list holds: the panel is placed once and does not jump while you type.
            className="fixed z-50 flex h-[min(440px,calc(100vh-16px))] w-80 flex-col overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)] [animation:sidebarMenuIn_var(--ui-motion-base)_var(--ui-ease)]"
        >
            <div className="px-4 pb-2 pt-3">
                <div className="text-[length:var(--ui-text-md)] font-medium text-[var(--ui-text)]">{place.label}</div>
                <div className="text-[length:var(--ui-text-xs)] leading-4 text-[var(--ui-text-muted)]">{t('own_menu.list_hint', 'Pick one to open it. Its pin keeps it in your menu.')}</div>
            </div>
            <label className="relative mx-3 mb-2 block">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-subtle)]" />
                <input ref={field} type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                    aria-label={t('own_menu.list_search', 'Search by name')} placeholder={t('own_menu.list_search', 'Search by name')} data-testid="menu-list-search"
                    className="h-9 w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] pl-9 pr-3 text-[length:var(--ui-text-md)] text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] focus:border-[var(--ui-border-strong)] focus:outline-none" />
            </label>
            <div className="min-h-0 flex-1 overflow-y-auto border-t border-[var(--ui-border)] p-1.5 custom-scrollbar">
                {things === null && note(t('own_menu.list_loading', 'Loading…'))}
                {things !== null && things.length === 0 && note(t('own_menu.list_empty', 'Nothing here yet.'))}
                {things !== null && things.length > 0 && shown.length === 0 && note(t('own_menu.list_no_match', 'Nothing matches.'))}
                <ul className="m-0 list-none p-0">
                    {shown.map((thing) => {
                        const leaf: MenuLeaf = { kind, id: String(thing.id), label: nameOfThing(thing) };
                        const kept = isKept(leaf);
                        return (
                            <ThingRow key={leaf.id} t={t} thing={thing} place={place} kept={kept}
                                onOpen={() => open(THING_PAGE[kind](leaf.id))} onToggle={() => (kept ? onRemove(leaf) : onKeep(leaf))} />
                        );
                    })}
                </ul>
            </div>
            <div className="border-t border-[var(--ui-border)] p-1.5">
                <NavLink href={place.href} onNavigate={() => open(place.page)} data-testid="menu-list-all"
                    className={`flex h-8 items-center rounded-[var(--ui-radius-md)] px-2.5 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] [text-decoration:none]! hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)] ${ROW_IDLE}`}>
                    {t('own_menu.list_all', 'Open {place}').replace('{place}', place.label)}
                </NavLink>
            </div>
        </div>,
        document.body,
    );
}
