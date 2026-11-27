import { Calendar } from 'lucide-react';
import { highlightSnippet } from './searchHighlight';
import { isImageAvatar, resolveAvatarSrc } from '../../utils/agentAvatar';
import { formatRelativeDate } from '../../utils/dateFormatters';
import useTranslation from '../../hooks/useTranslation';
import type { TranslateFn } from '../../hooks/useTranslation';
import type { SearchHit } from '../../api/queries/shellSearch';
import type { ResultRowProps } from './SearchOverlay.types';

const formatDate = (dateStr: string | number | Date | null) => formatRelativeDate(dateStr, {
    fallbackOptions: { year: 'numeric', month: 'short', day: 'numeric' },
});

/** The small label next to the title: whose chat, which project, what kind of item. */
function badgeOf(kind: string, hit: SearchHit, t: TranslateFn): string | null {
    if (kind === 'chats') return hit.agentName || t('search.chat', 'Chat');
    if (kind === 'projectChats') return hit.projectName ? t('search.in_project', 'In {project}', { project: hit.projectName }) : t('search.chat', 'Chat');
    if (kind === 'projectItems') {
        const type = hit.itemType ? t(`search.item.${hit.itemType}`, hit.itemType) : '';
        return [type, hit.projectName ? t('search.in_project', 'In {project}', { project: hit.projectName }) : ''].filter(Boolean).join(' · ');
    }
    return null;
}

/** The line under the title: the server's excerpt, or for a chat found by its title, that it was. */
function snippetOf(kind: string, hit: SearchHit, t: TranslateFn): string {
    if (hit.snippet) return hit.snippet;
    if ((kind === 'chats' || kind === 'projectChats') && hit.matchRole === 'title') return t('search.title_match', 'Found in the title');
    return '';
}

function RowIcon({ kind, hit, group }: Pick<ResultRowProps, 'kind' | 'hit' | 'group'>) {
    const avatar = kind === 'agents' ? hit.avatar : (kind === 'chats' ? hit.agentAvatar : null);
    if (avatar && isImageAvatar(avatar)) {
        return (
            <div className="w-8 h-8 rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
                <img src={resolveAvatarSrc(avatar)} alt="" className="w-full h-full object-contain" />
            </div>
        );
    }
    if (avatar) {
        return <div className="w-8 h-8 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] flex items-center justify-center text-base leading-none">{avatar}</div>;
    }
    const Icon = group.Icon;
    return (
        <div className="w-8 h-8 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)]">
            <Icon className="w-4 h-4" aria-hidden="true" />
        </div>
    );
}

export const ResultRow = ({ hit, kind, group, query, idx, selected, onSelect, onHover }: ResultRowProps) => {
    const { t } = useTranslation();
    const badge = badgeOf(kind, hit, t);
    const snippet = snippetOf(kind, hit, t);
    return (
        <button
            type="button"
            id={`search-result-${idx}`}
            data-idx={idx}
            data-testid={`search-result-${hit.id}`}
            role="option"
            aria-selected={selected}
            onClick={onSelect}
            onMouseEnter={onHover}
            className={`w-full text-left p-3 rounded-lg transition-colors flex gap-3 ${selected ? 'bg-[var(--bg-secondary)]' : 'hover:bg-[var(--bg-secondary)]/60'}`}
        >
            <div className="flex-shrink-0 mt-0.5"><RowIcon kind={kind} hit={hit} group={group} /></div>
            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-sm font-semibold text-[var(--text-primary)] truncate">{hit.name || t('search.untitled', 'Untitled')}</span>
                    {badge && (
                        <span className="flex-shrink-0 max-w-[50%] truncate text-[10px] font-medium px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-tertiary)] border border-[var(--border-subtle)]">
                            {badge}
                        </span>
                    )}
                </div>
                {snippet && (
                    <div
                        className="text-xs text-[var(--text-secondary)] line-clamp-2 leading-relaxed"
                        dangerouslySetInnerHTML={{ __html: highlightSnippet(snippet, query) }} // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- highlightSnippet escapes the snippet and the query before it adds <mark> (searchHighlight.ts)
                    />
                )}
                {hit.updatedAt && (
                    <div className="flex items-center gap-1 mt-1 text-[10px] text-[var(--text-muted)]">
                        <Calendar className="w-2.5 h-2.5" aria-hidden="true" />
                        {formatDate(hit.updatedAt)}
                    </div>
                )}
            </div>
        </button>
    );
};
