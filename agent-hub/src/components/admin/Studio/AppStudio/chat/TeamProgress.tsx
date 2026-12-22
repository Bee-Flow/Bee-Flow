import type { TeamAgentRow, TeamRunView } from '@/hooks/appBuilderStream/team';
import type { ModelUsage } from '@/hooks/appBuilderStream/contextUsage';
import useTranslation from '@/hooks/useTranslation';

/** Count assigned agents, not estimated time. Retries reuse their original
 * row so a failed part never appears complete while it is being repaired. */
export function TeamProgress({ run }: { run: TeamRunView }) {
    const { t } = useTranslation();
    const parts = run.agents.filter(agent => agent.kind !== 'coordinator');
    if (!parts.length || run.awaiting) return null;
    const complete = parts.filter(agent => agent.state === 'done').length;
    // Older runs marked all parts done even if the final checks failed.
    if (run.result && complete === parts.length && run.checks.some(c => c.status === 'failed')) return null;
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

export function PartialCache({ stats }: { stats: ModelUsage }) {
    const { t } = useTranslation();
    if (!stats.observedRounds || stats.observedRounds === stats.rounds) return null;
    return <p>{t('studio_conversation.partial_cache', 'Reuse was measured for {known} of {total} requests.', {
        known: stats.observedRounds, total: stats.rounds,
    })}</p>;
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
            <PartialCache stats={stats} />
        </div>
    );
}
