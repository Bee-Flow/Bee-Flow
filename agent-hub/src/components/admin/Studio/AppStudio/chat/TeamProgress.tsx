import type { TeamAgentRow, TeamRunView } from '@/hooks/appBuilderStream/team';
import useTranslation from '@/hooks/useTranslation';

/** Count assigned agents, not estimated time. Retries reuse their original
 * row so a failed part never appears complete while it is being repaired. */
export function TeamProgress({ run }: { run: TeamRunView }) {
    const { t } = useTranslation();
    const parts = run.agents.filter(agent => agent.kind !== 'coordinator');
    if (!parts.length || run.awaiting) return null;
    const complete = parts.filter(agent => agent.state === 'done').length;
    return (
        <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--text-primary)]">
                    {t('studio_conversation.specialists', 'Specialists')}
                </span>
                <span className="tabular-nums">
                    {t('studio_conversation.team_progress', '{complete} of {total} finished', { complete, total: parts.length })}
                </span>
            </div>
            <div className="studio-agent-progress" aria-hidden>
                {parts.map(agent => <span key={agent.id} data-state={agent.state} />)}
            </div>
        </div>
    );
}

export function AgentUsage({ agent }: { agent: TeamAgentRow }) {
    const { t, resolvedLocale } = useTranslation();
    const stats = agent.modelUsage;
    if (!stats?.rounds) return null;
    const tokens = (stats.inputTokens + stats.outputTokens).toLocaleString(resolvedLocale);
    return (
        <div className="text-[11px] tabular-nums text-[var(--text-secondary)]">
            {stats.observedRounds > 0
                ? t('studio_conversation.agent_used', '{tokens} tokens used · {cached} reused', {
                    tokens, cached: stats.cachedTokens.toLocaleString(resolvedLocale),
                })
                : t('studio_conversation.agent_unmeasured', '{tokens} tokens used · reuse not reported', { tokens })}
        </div>
    );
}
