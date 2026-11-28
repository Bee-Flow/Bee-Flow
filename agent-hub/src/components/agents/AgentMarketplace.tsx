import React, { useState, useMemo, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAgentInitials, getAgentColor } from '../../utils/helpers';
import { isImageAvatar, resolveAvatarSrc, pickAgentAvatar } from '../../utils/agentAvatar';
import { ChevronDown, ChevronUp, X, Search, Heart, EyeOff, Pencil, Bot, Plus } from 'lucide-react';
import { EmptyState } from '@/ui/EmptyState';
import { Button } from '@/ui/Button';
import { useTranslation } from '../../hooks/useTranslation';
import scopedStorage from '../../utils/scopedStorage';
import type { MarketAgent, AgentCardProps, AgentMarketplaceProps } from './AgentMarketplace.types';

const STATIC_CATEGORIES_BEFORE_KEYS = [
    { key: 'popular', tKey: 'store.tab_popular' },
    { key: 'lastused', tKey: 'store.tab_last_used' },
];

const STATIC_CATEGORIES_AFTER_KEYS = [
    { key: 'favorites', tKey: 'store.tab_favorites' },
    { key: 'all', tKey: 'store.tab_all' },
];

// The type filter is the organisation's own agent categories (the chips
// above); the keyword chips that used to sit here (Research, Coding, "Data &
// APIs", matched on English words like "python" or "sql") were a developer's
// taxonomy a member could not use.
const SORT_OPTIONS = [
    { key: 'top', tKey: 'shell_nav.store_sort_recommended', fallback: 'Recommended' },
    { key: 'popular', tKey: 'shell_nav.store_sort_most_used', fallback: 'Most used' },
    { key: 'newest', tKey: 'shell_nav.store_sort_recent', fallback: 'Recently updated' },
    { key: 'az', tKey: 'shell_nav.store_sort_az', fallback: 'Alphabetical' },
];

const STATIC_TYPE_MAP: Record<string, string> = {};

const getAgentType = (a: MarketAgent) => {
    if (a.category_id) return `cat_${a.category_id}`;
    return 'agent';
};

// Filter to only normal org-created agents — hide system/swarm agents and
// research agents. System agents (owner_id === 'system') power internal
// pipelines like memory extraction, conversation-starter generation, prompt
// design etc.; they have no user-facing chat surface and showing them in the
// marketplace just confuses users (and globally-scoped admins, who would
// otherwise see them on every install).
const isNormalAgent = (a: MarketAgent | null | undefined) => {
    if (!a) return false;
    if (a._type === 'research') return false;
    if (a.owner_id === 'system' || a.owner_id === 'swarm') return false;
    return true;
};

/** "Made by me": the agents this person owns (not those an admin may merely edit). */
const madeBy = (a: MarketAgent, user: { id?: string | null } | null | undefined) => !!user?.id && a.owner_id === user.id;

/* ── Agent Card ── */
const AgentCard = React.memo(({ agentId, name, avatar, description, typeLabel, isFavorite, isOwner, onSelect, onToggleFavorite, onUnpublish, onEdit }: AgentCardProps) => {
    const { t } = useTranslation();
    return (
    <div
        onClick={onSelect}
        className="group relative p-4 rounded-xl border cursor-pointer transition-shadow duration-150 hover:shadow-md flex flex-col [background:var(--bg-primary)] [border-color:var(--border-subtle)] min-h-[130px]"
        data-testid={`agent-card-${agentId}`}
    >
        <div className="absolute top-3 right-3 flex items-center gap-1 z-10">
            {isOwner && onEdit && (
                <button
                    onClick={(e) => { e.stopPropagation(); onEdit(); }}
                    className="p-1.5 rounded-lg transition-opacity opacity-0 group-hover:opacity-100 hover:brightness-90 bg-[var(--bg-tertiary)]"
                    title={t('agent.agent_marketplace_edit_agent', 'Edit agent')}
                    aria-label={t('agent.agent_marketplace_edit_agent', 'Edit agent')}
                    data-testid={`agent-edit-${agentId}`}
                >
                    <Pencil className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                </button>
            )}
            {isOwner && onUnpublish && (
                <button
                    onClick={(e) => { e.stopPropagation(); onUnpublish(agentId); }}
                    className="p-1.5 rounded-lg transition-opacity opacity-0 group-hover:opacity-100 bg-[var(--bg-tertiary)]"
                    title={t('agent.agent_marketplace_unpublish_agent', 'Unpublish agent')}
                    aria-label={t('agent.agent_marketplace_unpublish_agent', 'Unpublish agent')}
                >
                    <EyeOff className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                </button>
            )}
            {/* Always visible: an outline until it is a favourite. Favourites
                are in the sidebar's Pinned section, one click to a new chat. */}
            <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleFavorite(agentId); }}
                className="p-1.5 rounded-lg [background:var(--bg-tertiary)]"
                aria-pressed={isFavorite}
                aria-label={isFavorite ? t('shell_nav.agent_unfavourite', 'Remove from favourite agents') : t('shell_nav.agent_favourite', 'Add to favourite agents')}
                title={isFavorite ? t('shell_nav.agent_unfavourite', 'Remove from favourite agents') : t('shell_nav.agent_favourite', 'Add to favourite agents')}
                data-testid={`agent-favourite-${agentId}`}
            >
                <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'text-red-500 fill-red-500' : 'text-[var(--text-muted)]'}`} />
            </button>
        </div>
        <div className="flex items-start gap-3">
            {(() => {
                const isImg = isImageAvatar(avatar);
                return (
                    <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold flex-shrink-0 overflow-hidden"
                        style={{
                            background: avatar && !isImg ? 'transparent' : (!avatar ? getAgentColor(name) : 'transparent'),
                            color: avatar ? undefined : 'white',
                            fontSize: avatar && !isImg ? '1.2rem' : undefined,
                        }}
                    >
                        {isImg
                            ? <img src={resolveAvatarSrc(avatar)} alt="" className="w-full h-full object-cover" />
                            : (avatar || getAgentInitials(name))}
                    </div>
                );
            })()}
            <div className="flex-1 min-w-0 pr-16">
                <h3 className="font-semibold text-[13px] truncate text-[var(--text-primary)]" title={name}>{name}</h3>
                <p className="text-xs mt-0.5 line-clamp-2 leading-relaxed text-[var(--text-secondary)]">
                    {description || t('shell_nav.agent_default_description', 'Ready to help.')}
                </p>
            </div>
        </div>
    </div>
);
});

/* ── Main Store ── */
const API = (import.meta.env.VITE_API_URL || '') + '/api/usage';
const NO_USAGE: Record<string, number> = {};

/** Calls per agent (monitoring API), for the popularity sort; a failed read sorts as no calls. */
function useAgentPopularity(): Record<string, number> {
    return useQuery<Record<string, number>>({
        queryKey: ['usage', 'callsByAgent'],
        staleTime: 0,
        retry: false,
        queryFn: async () => {
            const r = await fetch(`${API}/agents`);
            const data: unknown = r.ok ? await r.json() : [];
            return Object.fromEntries((Array.isArray(data) ? data : []).filter((d) => d?.agent_id).map((d) => [d.agent_id, d.calls || 0]));
        },
    }).data ?? NO_USAGE;
}

const AgentMarketplace = ({ agents = [], favorites = [], categories = [], onToggleFavorite, onSelect, onClose, onUnpublish, onEditAgent, user }: AgentMarketplaceProps) => {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const [showFilters, setShowFilters] = useState(false);
    const [activeCategory, setActiveCategory] = useState('popular');
    const [sortBy, setSortBy] = useState('top');
    const usageByAgent = useAgentPopularity();
    const [recents, setRecents] = useState<string[]>(() => scopedStorage.getJSON<string[]>('agent_marketplace_recents', []) ?? []);

    // Build category list dynamically: static before + dynamic org categories + static after
    const CATEGORIES = useMemo(() => {
        const before = STATIC_CATEGORIES_BEFORE_KEYS.map(c => ({ key: c.key, label: t(c.tKey) }));
        const after = STATIC_CATEGORIES_AFTER_KEYS.map(c => ({ key: c.key, label: t(c.tKey) }));
        const dynamicCats = categories.map(c => ({ key: `cat_${c.id}`, label: `${c.icon || ''} ${c.name}`.trim() }));
        // "Made by me" only for someone who made an agent: an empty chip is a dead end.
        const mine = agents.some(a => isNormalAgent(a) && madeBy(a, user)) ? [{ key: 'mine', label: t('shell.agents.tab_mine', 'Made by me') }] : [];
        return [...before, ...dynamicCats, ...mine, ...after];
    }, [categories, t, agents, user]);

    // Build a type map that includes dynamic categories
    const TYPE_MAP = useMemo(() => {
        const map: Record<string, string> = { ...STATIC_TYPE_MAP };
        categories.forEach(c => { map[`cat_${c.id}`] = c.name; });
        return map;
    }, [categories]);

    // BFSF-272: categories are deletable/mergeable now — when the active chip's
    // category vanishes, fall back to 'popular' instead of filtering to a
    // silently empty list (KBsStudio pattern).
    if (activeCategory.startsWith('cat_') && !categories.some(c => `cat_${c.id}` === activeCategory)) {
        setActiveCategory('popular');
    }

    const handleSelect = useCallback((agent: MarketAgent) => {
        const r = scopedStorage.getJSON<string[]>('agent_marketplace_recents', []) ?? [];
        const updated = [agent.id, ...r.filter(id => id !== agent.id)].slice(0, 8);
        scopedStorage.setJSON('agent_marketplace_recents', updated);
        setRecents(updated);
        onSelect(agent);
    }, [onSelect]);

    const filtered = useMemo(() => {
        let list = agents.filter(isNormalAgent);
        if (search.trim()) {
            const q = search.toLowerCase();
            list = list.filter(a => a.name.toLowerCase().includes(q) || (a.description || '').toLowerCase().includes(q));
        }
        if (activeCategory === 'favorites') list = list.filter(a => favorites.includes(a.id));
        else if (activeCategory === 'mine') list = list.filter(a => madeBy(a, user));
        else if (activeCategory === 'popular') {
            list = [...list].sort((a, b) => {
                const diff = (usageByAgent[b.id] || 0) - (usageByAgent[a.id] || 0);
                if (diff !== 0) return diff;
                const favDiff = (favorites.includes(a.id) ? 0 : 1) - (favorites.includes(b.id) ? 0 : 1);
                if (favDiff !== 0) return favDiff;
                return a.name.localeCompare(b.name);
            }).slice(0, 6);
        }
        else if (activeCategory === 'lastused') list = list.filter(a => recents.includes(a.id)).slice(0, 6);
        else if (activeCategory !== 'all') list = list.filter(a => getAgentType(a) === activeCategory);

        const sorted = [...list];
        sorted.sort((a, b) => {
            if (sortBy === 'popular' || activeCategory === 'popular') {
                return (usageByAgent[b.id] || 0) - (usageByAgent[a.id] || 0);
            }
            if (activeCategory === 'lastused') {
                return recents.indexOf(a.id) - recents.indexOf(b.id);
            }
            if (sortBy === 'top') {
                const d = (favorites.includes(a.id) ? 0 : 1) - (favorites.includes(b.id) ? 0 : 1);
                return d !== 0 ? d : a.name.localeCompare(b.name);
            }
            if (sortBy === 'newest') return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
            return a.name.localeCompare(b.name);
        });
        return sorted;
    }, [agents, search, activeCategory, favorites, sortBy, usageByAgent, recents, user]);


    // Eligible-for-marketplace total. Used as the denominator in "X of Y agents"
    // so the count doesn't claim there are 12 agents when 9 of them are hidden
    // system/swarm entries that the user can't actually see.
    const marketplaceAgents = useMemo(() => agents.filter(isNormalAgent), [agents]);

    const hasActiveFilters = activeCategory !== 'all';
    const isSearching = search.trim().length > 0;

    const cardData = useMemo(() => filtered.map(a => {
        // BFSF-271: prefer the server's per-agent edit verdict (can_edit on
        // /agents/published rows) over the local owner heuristic — the server
        // is the single policy source. Fall back to the heuristic for rows
        // from older servers that don't carry the field yet.
        const isOwner = typeof a.can_edit === 'boolean'
            ? a.can_edit
            : !!(user && (a.owner_id === user.id || user.isAdmin || (user.permissions || []).includes('all')));
        const avatar = pickAgentAvatar(a);
        return {
            id: a.id, name: a.name, avatar, description: a.description,
            typeLabel: TYPE_MAP[getAgentType(a)] || t('store.badge_agent'), isFavorite: favorites.includes(a.id), isOwner, agent: a,
        };
    }), [filtered, favorites, TYPE_MAP, user, t]);
    // Who may open the agent editor is decided once, by the hub: it passes
    // `onEditAgent` only to someone holding an agent right (create_agents or
    // manage_agents). A second check here hid the button from exactly them.

    return (
        <div className="flex-1 flex flex-col overflow-hidden w-full h-full bg-[var(--bg-secondary)]" data-testid="agent-marketplace">
            {/* Header */}
            <div className={`px-6 pt-5 pb-4 bg-[var(--bg-primary)] border-[var(--border-subtle)] ${onClose ? 'border-b' : ''}`}>
                {onClose && (
                <div className="flex items-center justify-between mb-3">
                    <h1 className="text-xl font-bold text-[var(--text-primary)]">{t('store.title')}</h1>
                    <div className="flex items-center gap-2">
                        {onEditAgent && (
                                <button
                                    onClick={() => onEditAgent()}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-all hover:bg-[var(--bg-tertiary)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                                    data-testid="marketplace-agent-editor"
                                >
                                    <Pencil className="w-3.5 h-3.5" />
                                    {t('store.agent_editor')}
                                </button>
                            )}
                        <button onClick={onClose} className="p-2 rounded-lg transition-colors text-[var(--text-muted)]">
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>
                )}

                {marketplaceAgents.length > 0 && (<>
                <div className="relative mb-3">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-muted)]" />
                    <input
                        type="text" placeholder={t('find.filter.placeholder', 'Filter')} aria-label={t('find.filter.agents', 'Filter agents')} value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full pl-9 pr-4 py-2 rounded-lg border text-sm focus:outline-none transition-all [background:var(--bg-secondary)] [border-color:var(--border-subtle)] [color:var(--text-primary)]!"
                        data-testid="marketplace-search"
                    />
                </div>
                {/* Under the filter, on the page as in the overlay: how many of the agents it shows. */}
                {marketplaceAgents.length > 0 && <p className="m-0 -mt-1 mb-2 text-xs text-[var(--text-muted)]" data-testid="marketplace-count">{t('store.count', { visible: filtered.length, total: marketplaceAgents.length })}</p>}

                {/* Category chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto py-1 [scrollbar-width:none]">
                    {CATEGORIES.map(cat => {
                        const active = activeCategory === cat.key;
                        return (
                            <button key={cat.key}
                                onClick={() => setActiveCategory(cat.key)}
                                className="px-3 py-1.5 rounded-lg text-xs font-medium transition-all shrink-0 border"
                                style={{
                                    background: active ? 'var(--text-primary)' : 'transparent',
                                    color: active ? 'var(--bg-primary)' : 'var(--text-secondary)',
                                    borderColor: active ? 'var(--text-primary)' : 'var(--border-subtle)',
                                }}
                                data-testid={`marketplace-category-${cat.key}`}
                            >{cat.label}</button>
                        );
                    })}
                </div>

                {/* Advanced toggle */}
                <button onClick={() => setShowFilters(!showFilters)}
                    className="flex items-center gap-1 text-[11px] font-medium mt-2 px-1 rounded transition-colors"
                    style={{ color: hasActiveFilters ? 'var(--accent-primary)' : 'var(--text-muted)' }}
                >
                    {showFilters ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    {t('store.advanced')}
                </button>

                {showFilters && (
                    <div className="mt-2 space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                        <div className="flex items-center gap-2">
                            <label htmlFor="marketplace-sort" className="text-[10px] font-medium text-[var(--text-muted)]">{t('shell_nav.store_sort', 'Sort')}</label>
                            <select id="marketplace-sort" value={sortBy} onChange={e => setSortBy(e.target.value)}
                                className="text-xs py-1 px-2 rounded-md border focus:outline-none cursor-pointer [background:var(--bg-secondary)] [color:var(--text-primary)]! [border-color:var(--border-subtle)]"
                            >
                                {SORT_OPTIONS.map(opt => <option key={opt.key} value={opt.key}>{t(opt.tKey, opt.fallback)}</option>)}
                            </select>
                            {hasActiveFilters && (
                                <button onClick={() => { setActiveCategory('popular'); setSortBy('top'); }}
                                    className="text-xs ml-auto hover:underline text-[var(--text-muted)]">{t('agent.agent_marketplace_reset', 'Reset')}</button>
                            )}
                        </div>
                    </div>
                )}
                </>)}
            </div>

            {/* Content */}
            <div className="flex-1 overflow-auto">
                <div className="px-6 py-5 space-y-5">

                    {/* Grid */}
                    <div>
                        {marketplaceAgents.length > 0 && <h2 className="text-[11px] font-semibold uppercase tracking-wider mb-3 text-[var(--text-muted)]">
                            {isSearching ? t('store.results') : activeCategory === 'all' ? t('store.all_agents') : CATEGORIES.find(c => c.key === activeCategory)?.label || t('store.badge_agent')}
                            <span className="font-normal ml-1 normal-case tracking-normal">({filtered.length})</span>
                        </h2>}

                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                            {cardData.map(d => (
                                <AgentCard key={d.id} agentId={d.id} name={d.name} avatar={d.avatar}
                                    description={d.description} typeLabel={d.typeLabel} isFavorite={d.isFavorite}
                                    isOwner={d.isOwner}
                                    onSelect={() => handleSelect(d.agent)} onToggleFavorite={onToggleFavorite}
                                    onUnpublish={onUnpublish}
                                    onEdit={d.isOwner && onEditAgent ? () => onEditAgent(d.agent) : undefined}
                                />
                            ))}
                        </div>

                        {marketplaceAgents.length === 0 && (
                            <div data-testid="marketplace-no-agents">
                                <EmptyState
                                    icon={Bot}
                                    message={t('agents_page.empty_message', 'An agent is a ready-made helper for one kind of work. It answers in your organisation\'s own words, using the knowledge and tools it was given.')}
                                    example={onEditAgent ? undefined : t('agents_page.empty_example', 'Your organisation has not shared any agents with you yet.')}
                                    action={onEditAgent ? <Button variant="primary" icon={Plus} onClick={() => onEditAgent()}>{t('agent_studio.new_agent', 'New agent')}</Button> : undefined}
                                    note={onEditAgent ? undefined : t('agents_page.empty_note', 'Ask your administrator to share an agent with you, or to let you build your own. Until then, Bee in the chat can already help with most things.')}
                                />
                            </div>
                        )}
                        {marketplaceAgents.length > 0 && filtered.length === 0 && (
                            <div className="py-16 flex flex-col items-center justify-center">
                                <div className="text-3xl mb-3">📭</div>
                                <h3 className="text-sm font-semibold mb-1 text-[var(--text-primary)]">{t('store.no_agents')}</h3>
                                <p className="text-xs text-center max-w-xs text-[var(--text-muted)]">{t('store.no_agents_hint')}</p>
                                <button onClick={() => { setActiveCategory('popular'); setSearch(''); }} className="mt-4 px-4 py-1.5 rounded-lg text-white text-xs font-semibold hover:opacity-90 bg-[var(--accent-primary)]">{t('store.clear_filters')}</button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default AgentMarketplace;
