import { useState } from 'react';
import { hostOf, type WebSource } from './activityModel';
import { messageWebSources } from './activitySteps';
import type { ChatMessage } from './messageTypes';
import type { TranslateFn } from '@/hooks/useTranslation';
import { messageContentToText } from '@/utils/messageShape';

/** How many chips stand under an answer before the rest is "+n more". */
export const MAX_WEB_CHIPS = 6;

/**
 * The web pages behind an answer, as chips under it: what a search listed and what a page read opened, kept with
 * each step by the server (core/tools/stepFacts.mts), so they are there after a reload too. A knowledge-base
 * answer has had its chips all along; a web answer had only the links the model chose to write.
 *
 * "Sources" are the pages the answer links to itself. What was read and not linked is "Also read": nothing is
 * called a source of a sentence it was not cited for. When the answer links to none, the row says only "Sources".
 *
 * NO FAVICONS. Fetching one from the site, or from a favicon service, tells that party who is researching what.
 * The tile is the first letter of the site.
 *
 * The caller gates this on `showSources`, like every other source of the answer.
 */
export default function WebSourceChips({ msg, t }: { msg: ChatMessage; t: TranslateFn }) {
    const [all, setAll] = useState(false);
    const { cited, others } = messageWebSources(msg, messageContentToText(msg.content));
    const total = cited.length + others.length;
    if (total === 0) return null;
    const room = all ? total : MAX_WEB_CHIPS;
    const shownCited = cited.slice(0, room);
    const shownOthers = others.slice(0, Math.max(0, room - shownCited.length));
    const hidden = total - shownCited.length - shownOthers.length;
    const newTab = t('chat_steps.sources.new_tab', 'Opens in a new tab');
    const LABEL = 'text-[10px] uppercase tracking-wide select-none text-[var(--text-tertiary)]';
    return (
        <div className="mt-2 flex flex-wrap items-center gap-1.5" data-testid="web-source-chips">
            <span className={LABEL}>{t('chat_steps.sources.title', 'Sources')}</span>
            {shownCited.map(source => <Chip key={source.url} source={source} newTab={newTab} cited />)}
            {cited.length > 0 && shownOthers.length > 0 && <span className={LABEL} data-testid="web-source-also">{t('chat_steps.sources.also_read', 'Also read')}</span>}
            {shownOthers.map(source => <Chip key={source.url} source={source} newTab={newTab} />)}
            {hidden > 0 && (
                <button type="button" onClick={() => setAll(true)} data-testid="web-source-more"
                    className="text-[10px] px-2 py-0.5 rounded-full border border-dashed border-[var(--border-subtle)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
                    {t('chat_steps.sources.more', '+{count} more', { count: hidden })}
                </button>
            )}
        </div>
    );
}

function Chip({ source, newTab, cited = false }: { source: WebSource; newTab: string; cited?: boolean }) {
    const host = hostOf(source.url);
    const title = source.title || host;
    return (
        <a href={source.url} target="_blank" rel="noopener noreferrer" title={`${title} · ${host} · ${newTab}`}
            data-testid="web-source-chip" data-cited={cited ? '' : undefined}
            className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] no-underline hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
            <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] bg-[var(--bg-tertiary)] text-[9px] font-semibold uppercase leading-none text-[var(--text-secondary)]" aria-hidden="true">{host.charAt(0)}</span>
            <span className="truncate">{title}</span>
            {source.title && <span className="shrink-0 text-[var(--text-tertiary)]">{host}</span>}
        </a>
    );
}
