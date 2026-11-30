import { Lock } from 'lucide-react';
import type { AgentListRow } from './agentCardFacts';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * A colleague's agent the viewer may not open: GET /agents/all?restricted=1 sends it
 * as name and owner only (server/usecases/agents/agentBuildRights.mts). The card says
 * who is building it and why it does not open; it offers no button, because the
 * server refuses to open or delete it for this viewer.
 */
export default function RestrictedAgentCard({ t, agent }: { t: TranslateFn; agent: AgentListRow }) {
    const owner = agent.owner_name
        ? t('agent_studio.card.restricted_owner', 'Made by {owner}', { owner: agent.owner_name })
        : t('agent_studio.card.restricted_owner_unknown', 'Made by a colleague');
    const why = agent.is_published
        ? t('agent_studio.card.restricted_not_shared', 'Not shared with you.')
        : t('agent_studio.card.restricted_draft', 'Still a draft. Only its maker or an admin can open it.');
    return (
        <li
            className="flex flex-col gap-1.5 rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-secondary)] px-4 py-3.5"
            data-testid="agent-card-restricted"
        >
            <span className="flex items-center gap-2 min-w-0">
                <Lock className="w-3.5 h-3.5 shrink-0 text-[var(--text-tertiary)]" aria-hidden="true" />
                <span className="font-semibold truncate text-[var(--text-secondary)]">
                    {agent.name || t('agent_studio.untitled', 'Untitled agent')}
                </span>
            </span>
            <span className="text-xs text-[var(--text-secondary)]">{owner}</span>
            <span className="text-xs text-[var(--text-tertiary)]">{why}</span>
        </li>
    );
}
