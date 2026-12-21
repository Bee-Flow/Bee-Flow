import { ChevronRight, Gauge } from 'lucide-react';
import { readContextWindow, readModelUsage } from '@/hooks/appBuilderStream/contextUsage';
import type { ContextWindow, ModelUsage } from '@/hooks/appBuilderStream/contextUsage';
import type { BuilderMessage } from '@/hooks/builderStream';
import type { TeamRunView } from '@/hooks/appBuilderStream/team';
import useTranslation from '@/hooks/useTranslation';

function usagePercent(read: number, input: number) {
    return input ? Math.round((100 * read) / input) : 0;
}

/** Never extrapolate a hit rate from measured models to unmeasured ones. */
function CacheFigures({ stats }: { stats: ModelUsage }) {
    const { t, resolvedLocale } = useTranslation();
    const format = (count: number) => count.toLocaleString(resolvedLocale);
    const reported = stats.observedRounds > 0;
    const cache = stats.observedInput
        ? t('studio_conversation.reused', '{count} of {total} ({percent}%)', {
            count: format(stats.cachedTokens), total: format(stats.observedInput),
            percent: usagePercent(stats.cachedTokens, stats.observedInput),
        })
        : reported ? format(0) : t('studio_conversation.unreported', 'Not reported');
    return (
        <div className="space-y-1">
            <dl className="studio-usage-values">
                <dt>{t('studio_conversation.received', 'Input tokens')}</dt><dd>{format(stats.inputTokens)}</dd>
                <dt>{t('studio_conversation.generated', 'Output tokens')}</dt><dd>{format(stats.outputTokens)}</dd>
                <dt>{t('studio_conversation.cache_read', 'Reused input')}</dt><dd>{cache}</dd>
                {stats.createdTokens > 0 && <>
                    <dt>{t('studio_conversation.cache_write', 'Written to cache')}</dt><dd>{format(stats.createdTokens)}</dd>
                </>}
            </dl>
            {reported && stats.observedRounds < stats.rounds && (
                <p>{t('studio_conversation.partial_cache', 'Reuse was measured for {known} of {total} requests.', {
                    known: stats.observedRounds, total: stats.rounds,
                })}</p>
            )}
        </div>
    );
}

function InputBudget({ info, team }: { info: ContextWindow; team: boolean }) {
    const { t, resolvedLocale } = useTranslation();
    const format = (count: number) => count.toLocaleString(resolvedLocale);
    const label = team ? t('studio_conversation.coordinator_input', 'Coordinator’s latest request')
        : t('studio_conversation.last_input', 'Latest request');
    const reduced = info.removedHistory + info.removedRounds > 0;
    return (
        <div className="space-y-1.5">
            <p className="font-medium text-[var(--text-primary)]">{label}</p>
            <meter min={0} max={info.inputLimit} value={Math.min(info.inputLimit, info.estimatedInput)}
                aria-label={label} className="block h-2 w-full" />
            <p>{t('studio_conversation.capacity', 'About {input} of {limit} input tokens. Room for a reply is reserved separately.', {
                input: format(info.estimatedInput), limit: format(info.inputLimit),
            })}</p>
            {reduced && <p>{t('studio_conversation.trimmed', 'Older steps stayed in your conversation and were left out of this request.')}</p>}
            {info.offered < info.available && <p>{t('studio_conversation.paged', 'The assistant can look up more tools as needed.')}</p>}
        </div>
    );
}

/** One collapsed receipt per reply. Never render prompts, raw tool results or internal reasoning. */
export default function ContextDetails({ item, team }: { item: BuilderMessage; team?: TeamRunView }) {
    const { t } = useTranslation();
    const stats = readModelUsage(team ? team.modelUsage : item.modelUsage);
    const info = readContextWindow(item.contextWindow);
    if (!info && !stats) return null;
    return (
        <details className="studio-usage group/usage text-xs leading-5 text-[var(--text-secondary)]">
            <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-md pr-1 hover:text-[var(--text-primary)]">
                <Gauge size={14} aria-hidden />
                {t('studio_conversation.usage', 'Context and usage')}
                <ChevronRight className="group-open/usage:rotate-90" size={13} aria-hidden />
            </summary>
            <div className="space-y-3 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] p-3">
                {info && <InputBudget info={info} team={!!team} />}
                {stats && (
                    <div className="space-y-1">
                        <p className="font-medium text-[var(--text-primary)]">
                            {team ? t('studio_conversation.team_total', 'All agents combined') : t('studio_conversation.response_total', 'Total for this reply')}
                        </p>
                        <CacheFigures stats={stats} />
                    </div>
                )}
            </div>
        </details>
    );
}
