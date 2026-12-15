import React, { useEffect, useId, useMemo, useState } from 'react';
import { UserPlus, Users } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { filterPrincipals, usePeopleDirectory, type Principal } from '@/api/queries/automation/people';

/**
 * "Add a person or group…": a search field over the org's people and groups,
 * with the hits as a list under it. Shared by the sharing dialog and the
 * notification recipients. `exclude` holds `type:id` keys already chosen.
 */
/** A server-side search instead of an automation's directory: the picker reports what is typed and lists what comes back. */
export interface PrincipalSource {
    principals: Principal[];
    loading: boolean;
    failed?: boolean;
    onQuery: (q: string) => void;
    /** Characters needed before the source is asked. */
    minChars: number;
}

function usePrincipalHits({ automationId, source, query, open, exclude, groupsOnly }: {
    automationId: string | null | undefined; source: PrincipalSource | undefined; query: string; open: boolean;
    exclude: Set<string> | undefined; groupsOnly: boolean;
}) {
    const directory = usePeopleDirectory(source ? null : automationId, { enabled: open, query: groupsOnly ? '' : query });
    const typedEnough = !source || query.trim().length >= source.minChars;
    const { hits, more } = useMemo(() => {
        if (source) {
            if (!typedEnough) return { hits: [], more: false };
            return { hits: source.principals.filter(p => (!groupsOnly || p.type === 'group') && !exclude?.has(`${p.type}:${p.id}`)), more: false };
        }
        const all = (directory.data || []).filter(p => !groupsOnly || p.type === 'group');
        return filterPrincipals(all, query, exclude);
    }, [source, typedEnough, directory.data, query, exclude, groupsOnly]);
    const loading = source ? typedEnough && source.loading : directory.isLoading;
    // The directory lists everyone it can; the last row invites typing, or a
    // few more letters when the list is cut off.
    const hint: PickerHint = source || loading || hits.length === 0 ? null : (more ? 'more' : (query.trim() ? null : 'type'));
    return { hits, loading, typedEnough, hint, failed: source ? !!source.failed : directory.isError, retry: source ? undefined : directory.retry };
}

type PickerHint = 'type' | 'more' | null;

function PrincipalList({ id, source, typedEnough, loading, hits, hint, active, onPick }: {
    id: string; source: PrincipalSource | undefined; typedEnough: boolean; loading: boolean; hits: Principal[]; hint: PickerHint; active: number; onPick: (p: Principal) => void;
}) {
    const { t } = useTranslation();
    return (
        <ul
            id={id}
            role="listbox"
            aria-label={t('automation_library.matching_people', 'Matching people and groups')}
            // Pressing on the list (its scrollbar included) must not take the
            // focus from the field, or the field's blur closes the list.
            onMouseDown={e => e.preventDefault()}
            className="absolute left-0 right-0 top-full mt-1 z-20 max-h-64 overflow-y-auto rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] shadow-lg py-1"
        >
            {source && !typedEnough && (
                <li role="presentation" className="px-3 py-2 text-xs text-[var(--text-secondary)]" data-testid="principal-min-chars">
                    {t('project_home.members.type_more', 'Type at least {n} characters', { n: source.minChars })}
                </li>
            )}
            {loading && (
                <li role="presentation" className="px-3 py-2 text-xs text-[var(--text-secondary)]">{t('automations.people.loading', 'Loading people…')}</li>
            )}
            {typedEnough && !loading && hits.length === 0 && (
                <li role="presentation" className="px-3 py-2 text-xs text-[var(--text-secondary)]">{t('automations.people.no_match', 'Nobody found')}</li>
            )}
            {hits.map((p, index) => (
                <li key={`${p.type}:${p.id}`} role="none">
                    <button type="button" tabIndex={-1} id={`${id}-${index}`} role="option" aria-selected={index === active}
                        onMouseDown={e => e.preventDefault()} onClick={() => onPick(p)}
                        className={`w-full flex items-center gap-2 px-3 py-1.5 cursor-pointer text-left text-xs hover:bg-[var(--bg-tertiary)] ${index === active ? 'bg-[var(--item-active-bg)]' : ''}`}>
                        <PrincipalAvatar principal={p} />
                        <span className="min-w-0">
                            <span className="block truncate font-medium text-[var(--text-primary)]">{p.name}</span>
                            <span className="block truncate text-[var(--text-tertiary)]">{principalDetail(p, t)}</span>
                        </span>
                    </button>
                </li>
            ))}
            {hint && (
                <li role="presentation" className="px-3 py-2 text-xs text-[var(--text-secondary)]" data-testid="principal-type-hint">
                    {hint === 'more'
                        ? t('automation_agent_calls.type_for_more', 'Type more of a name to see the others')
                        : t('automation_agent_calls.type_to_find', 'Type a name to find someone')}
                </li>
            )}
        </ul>
    );
}

export default function PrincipalPicker({ automationId, source, onPick, exclude, groupsOnly = false, autoFocus = false, inputRef, label, placeholder }: {
    /** The automation whose organisation's people are listed. Not needed with a `source`. */
    automationId?: string | null | undefined;
    source?: PrincipalSource;
    onPick: (p: Principal) => void;
    exclude?: Set<string>;
    groupsOnly?: boolean;
    autoFocus?: boolean;
    inputRef?: React.Ref<HTMLInputElement>;
    label?: string;
    placeholder?: string;
}) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    const listId = useId();
    const { hits, loading, typedEnough, hint, failed, retry } = usePrincipalHits({ automationId, source, query, open: open || autoFocus, exclude, groupsOnly });

    const expanded = open && !failed;
    const activeId = expanded && hits[active] ? `${listId}-${active}` : undefined;
    useEffect(() => {
        if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
    }, [activeId]);

    const pick = (p: Principal) => {
        onPick(p);
        setQuery('');
        source?.onQuery('');
        setOpen(false);
    };

    return (
        <div className="relative flex-1 min-w-0">
            <label className="flex items-center gap-1.5 px-2.5 py-[7px] rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] focus-within:border-[var(--accent-primary)]">
                <UserPlus className="w-[13px] h-[13px] text-[var(--text-tertiary)] shrink-0" aria-hidden />
                <input
                    type="text"
                    ref={inputRef} id={`${listId}-field`}
                    value={query}
                    autoFocus={autoFocus}
                    role="combobox"
                    aria-expanded={expanded}
                    aria-autocomplete="list"
                    aria-activedescendant={activeId}
                    aria-controls={expanded ? listId : undefined}
                    aria-label={label ?? (groupsOnly ? t('automations.people.add_group', 'Add a group') : t('automations.people.add', 'Add a person or group'))}
                    placeholder={placeholder ?? (groupsOnly ? t('automations.people.add_group_placeholder', 'Add a group…') : t('automations.people.add_placeholder', 'Add a person or group…'))}
                    onFocus={() => { setActive(-1); setOpen(true); }}
                    onClick={() => setOpen(true)}
                    onBlur={() => setOpen(false)}
                    onKeyDown={e => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Escape' && expanded) {
                            e.preventDefault();
                            e.stopPropagation();
                            setOpen(false);
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            setOpen(true);
                            const last = hits.length - 1;
                            setActive(e.key === 'ArrowDown' ? Math.min(expanded ? active + 1 : 0, last)
                                : !expanded || active <= 0 ? last : active - 1);
                        } else if (e.key === 'Enter' && expanded) {
                            e.preventDefault();
                            if (hits[active]) pick(hits[active]);
                        }
                    }}
                    onChange={(e) => { setQuery(e.target.value); setActive(-1); setOpen(true); source?.onQuery(e.target.value); }}
                    className="flex-1 min-w-0 bg-transparent outline-none text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)]"
                />
            </label>
            {failed && retry && (
                <p role="alert" className="mt-1 text-xs text-[var(--error-ink)]">
                    {t('automation_library.directory_error', 'Could not load people and groups.')}
                    <button type="button" onClick={() => { document.getElementById(`${listId}-field`)?.focus(); retry(); }} className="ml-2 underline">
                        {t('automation_library.retry_load', 'Try again')}
                    </button>
                </p>
            )}
            {expanded && <PrincipalList id={listId} source={source} typedEnough={typedEnough} loading={loading} hits={hits} hint={hint} active={active} onPick={pick} />}
        </div>
    );
}

type T = ReturnType<typeof useTranslation>['t'];

export function principalDetail(p: { type: string; detail?: string | null; memberCount?: number | null }, t: T): string {
    if (p.type === 'group') {
        return p.memberCount != null
            ? t('automations.people.group_members', 'group · {n} people', { n: p.memberCount })
            : t('automations.people.group', 'group');
    }
    return p.detail || '';
}

/** 26px round avatar: the initial for a person, a people icon on an AI tint for a group. */
export function PrincipalAvatar({ principal }: { principal: { type: string; name: string } }) {
    if (principal.type === 'group') {
        return (
            <span className="w-[26px] h-[26px] rounded-full grid place-items-center shrink-0 bg-[color-mix(in_srgb,var(--type-ai)_16%,transparent)] text-[var(--type-ai)]">
                <Users className="w-[13px] h-[13px]" aria-hidden />
            </span>
        );
    }
    return (
        <span className="w-[26px] h-[26px] rounded-full grid place-items-center shrink-0 bg-[var(--bg-tertiary)] font-bold text-[var(--text-primary)]">
            {(principal.name || '?').trim().charAt(0).toUpperCase()}
        </span>
    );
}
