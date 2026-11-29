import type { SearchTarget } from '../shell/searchGroups';
import type { ChatSearchResult } from '../shell/SearchOverlay.types';
import type { ToolboxSearchAccess } from '../shell/useToolboxSearch';

/** The hub's openers a search result may need: its own chat, a project's thread, an agent, a page. */
export interface SearchOpeners<A extends { id: string }> {
    onSelectResult?: (result: ChatSearchResult) => void;
    onOpenThread?: (thread: { id: string; type: string; agentId: string | null }) => void;
    onNavigate?: (page: string) => void;
    agents?: A[];
    onSelectAgent?: (agent: A) => void;
    /** Which Toolbox kinds this person may find (the Toolbox's own gates); none without it. */
    toolbox?: ToolboxSearchAccess | null;
}

/** Opens one search result where it lives (the overlay and the result page alike). */
export function openSearchTarget<A extends { id: string }>(target: SearchTarget | null, openers: SearchOpeners<A>): void {
    if (!target) return;
    if (target.type === 'chat') openers.onSelectResult?.(target.result);
    else if (target.type === 'thread') openers.onOpenThread?.(target.thread);
    else if (target.type === 'page') openers.onNavigate?.(target.page);
    else {
        const agent = openers.agents?.find((a) => a.id === target.agentId);
        if (agent) openers.onSelectAgent?.(agent);
    }
}
