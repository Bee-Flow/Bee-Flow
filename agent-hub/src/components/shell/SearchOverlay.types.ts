import type React from 'react';
import type { SearchHit } from '../../api/queries/shellSearch';
import type { SearchGroupDef } from './searchGroups';
import type { SearchPlace } from './searchPlaces';
import type { ToolboxSearchAccess } from './useToolboxSearch';

/** An own chat, in the shape the hub's chat opener takes. */
export interface ChatSearchResult {
    kind: 'agent' | 'direct';
    id: string;
    agent_id: string;
}

export interface SearchOverlayProps<A extends { id: string }> {
    isOpen: boolean;
    onClose: () => void;
    /** Opens one of the member's own chats. */
    onSelectResult: (result: ChatSearchResult) => void;
    /** The agents the hub can open a chat with, and how it opens one. */
    agents?: A[];
    onSelectAgent?: (agent: A) => void;
    /** Opens a chat shared into a project (the hub's project thread opener). */
    onOpenThread?: (thread: { id: string; type: string; agentId: string | null }) => void;
    /** Goes to a page by its page name ('documents/<id>', 'projects/<id>', 'studio/…') or an address ('/app/search?q=…'). */
    onNavigate?: (page: string) => void;
    /** Which Toolbox kinds this person may find (the Toolbox's own gates); none without it. */
    toolbox?: ToolboxSearchAccess | null;
    /** The places of the menu this person has (useSearchPlaces); what everyone has without it. */
    places?: SearchPlace[];
}

export interface ResultRowProps {
    hit: SearchHit;
    kind: string;
    group: SearchGroupDef;
    onSelect: () => void;
    query: string;
    idx: number;
    selected: boolean;
    onHover: () => void;
}

export interface EmptyStateProps {
    title: string;
    hint?: string | null;
    children?: React.ReactNode;
}
