import { ArrowRight, ChevronRight, LayoutGrid, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyEvent } from 'react';
import AppIcon from '@/components/icons/AppIcon';
import { isSearchHotkey } from '@/components/search/openSearch';
import Modal from '@/components/shared/Modal';
import { usePortalDocument } from '@/components/shared/portalRoot';
import useTranslation from '@/hooks/useTranslation';
import type { NavigateFn } from '../actionRunner/runnerContext';
import AppPortalScope from '../AppPortalScope';
import MobileNav from './MobileNav';
import NavLinks from './NavLinks';
import type { NavModel, NavScreen } from './navModel';
import type { ShellItem } from './shellOptions';
import UserMenu, { type UserMenuViewer } from './UserMenu';
import './workspace.css';

interface BarProps {
    model: NavModel;
    items: ShellItem[];
    screen: NavScreen | null;
    onNavigate: NavigateFn | null;
    viewer: UserMenuViewer | null;
    onExit: (() => void) | null;
    editor?: boolean;
    bottom?: boolean;
    search?: React.ReactNode;
}

interface Destination {
    id: string;
    label: string;
    icon?: string | null;
    hint?: string | null;
    group?: string;
    title?: string;
}

function destinations(model: NavModel, items: ShellItem[], shortcut: string) {
    const groups = new Map(model.groups.flatMap(group => group.screens.map(s => [s.id, group.label] as const)));
    const result: Destination[] = model.flat.map(screen => ({
        id: screen.id, label: screen.name || '', title: screen.title, hint: screen.description, icon: screen.icon, group: groups.get(screen.id),
    }));
    for (const item of items) {
        if (item.screenId && !result.some(r => r.id === item.screenId && r.label === item.label)) {
            result.push({ id: item.screenId, label: item.label, icon: item.icon, group: shortcut });
        }
    }
    return result;
}

function useFinder(editor: boolean) {
    const doc = usePortalDocument();
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const handle = (event: KeyboardEvent) => {
            if (event.defaultPrevented || !isSearchHotkey(event)) return;
            const shell = trigger.current?.closest('.app-shell');
            const local = shell?.contains(doc.activeElement);
            // The hub also owns Ctrl+K. A focused chat or inspector keeps that shortcut.
            if (!open && !local && (editor || doc.activeElement !== doc.body)) return;
            if (!open && doc.querySelector('[aria-modal="true"]')) return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(value => !value);
        };
        doc.addEventListener('keydown', handle);
        return () => doc.removeEventListener('keydown', handle);
    }, [doc, open, editor]);
    return { open, setOpen, trigger };
}

function folded(text: string) {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

function matchingScreens(options: Destination[], query: string) {
    const term = folded(query.trim());
    if (!term) return options;
    const words = term.split(/\s+/);
    const score = (row: Destination) => {
        const label = folded(row.label);
        if (label === term) return 0;
        if (label.startsWith(term)) return 1;
        if (words.every(word => label.includes(word))) return 2;
        const target = folded([row.label, row.title, row.group, row.hint].join(' '));
        return words.every(word => target.includes(word)) ? 3 : -1;
    };
    return options.map(row => ({ row, rank: score(row) })).filter(hit => hit.rank >= 0)
        .sort((a, b) => a.rank - b.rank).map(hit => hit.row);
}

function Finder({ options, label, close, onNavigate }: {
    options: Destination[]; label: string; close: () => void; onNavigate: NavigateFn | null;
}) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const list = useId();
    const results = matchingScreens(options, query);
    const current = results[index];
    const pick = (row: Destination) => { close(); onNavigate?.(row.id); };
    const handle = (e: ReactKeyEvent<HTMLInputElement>) => {
        if (!results.length || e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' && current) { e.preventDefault(); pick(current); return; }
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const next = (index + (e.key === 'ArrowUp' ? -1 : 1) + results.length) % results.length;
        setIndex(next);
        input.current?.ownerDocument.getElementById(list + '-' + next)?.scrollIntoView?.({ block: 'nearest' });
    };
    return (
        <AppPortalScope open>
            <Modal open onClose={close} variant="bare" label={label} initialFocus={input} className="w-[550px]">
                <div className="bfw-picker">
                    <div className="bfw-input">
                        <Search size={19} aria-hidden />
                        <input ref={input} type="text" role="combobox" aria-expanded="true" aria-controls={list}
                            aria-label={label} placeholder={label} autoComplete="off" aria-autocomplete="list"
                            aria-activedescendant={current ? list + '-' + index : undefined}
                            value={query} onChange={e => { setQuery(e.target.value); setIndex(0); }} onKeyDown={handle} />
                        <button type="button" aria-label={t('studio_operations.close_search', 'Close search')} onClick={close}><X size={17} aria-hidden /></button>
                    </div>
                    <div role="listbox" id={list} aria-label={label} className="bfw-options">
                        {results.map((row, i) => <button key={list + '-' + i} id={list + '-' + i} type="button" role="option"
                            tabIndex={-1} aria-selected={i === index} onClick={() => pick(row)}>
                            {row.icon ? <AppIcon name={row.icon} className="size-4" /> : <LayoutGrid size={16} aria-hidden />}
                            <span>{row.label}{row.hint && <small>{row.hint}</small>}</span>
                            {row.group && <small>{row.group}</small>}
                            <ArrowRight size={15} aria-hidden />
                        </button>)}
                    </div>
                    {!results.length && <p role="status">{t('studio_operations.no_page', 'No matching screens. Try a different name.')}</p>}
                </div>
            </Modal>
        </AppPortalScope>
    );
}

/** Only destinations from the viewer's filtered menu ever enter the finder. */
export default function WorkspaceBar({ model, items, screen, onNavigate, viewer, onExit, search, bottom }: BarProps) {
    const group = model.groups.find(g => g.screens.some(s => s.id === screen?.id));
    const links = items.filter(item => item.screenId).slice(0, 3);
    return (
        <header className="bfw-bar">
            {!bottom && <div className="bfw-mobile"><MobileNav model={model} activeScreen={screen} onNavigate={onNavigate} items={items} always /></div>}
            <div className="bfw-path">
                {group && <><span>{group.label}</span><ChevronRight size={14} aria-hidden /></>}
                <strong>{screen?.name}</strong>
            </div>
            {search}
            <NavLinks variant="bar" items={links} screenId={screen?.id} onNavigate={onNavigate} />
            <UserMenu viewer={viewer} onExit={onExit} direction="down" />
        </header>
    );
}

/** Render one finder in the visible bar. Hidden layouts must not own Ctrl+K. */
export function MenuSearch({ model, items, onNavigate, editor }: Pick<BarProps, 'model' | 'items' | 'onNavigate' | 'editor'>) {
    const { t } = useTranslation();
    const { open, setOpen, trigger } = useFinder(!!editor);
    const label = t('studio_operations.find_screen', 'Find a screen');
    return (
        <>
            <button type="button" ref={trigger} className="bfw-search" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k"
                aria-label={label} onClick={() => setOpen(true)}>
                <Search size={16} aria-hidden /><span>{label}</span><kbd>{t('studio_operations.shortcut', 'Ctrl K')}</kbd>
            </button>
            {open && <Finder label={label} options={destinations(model, items, t('studio_operations.quick', 'Shortcut'))}
                close={() => setOpen(false)} onNavigate={onNavigate} />}
        </>
    );
}
