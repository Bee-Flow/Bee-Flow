import { Bot, Upload } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { useAgentBindings } from '@/api/queries/automation/agentBindings';
import type { LiveState } from './liveState';

/**
 * An automation an agent starts runs its LIVE version: a change saved since
 * then does nothing for the colleagues who ask the agent until it goes live.
 * One line under the bar says so, with the button that makes it live.
 */
export default function AgentLiveHint({ automationId, triggerKind, live, busy = false, onPublish }: {
    automationId?: string | null;
    triggerKind?: string | null;
    live: LiveState;
    busy?: boolean;
    onPublish?: (() => void) | null;
}) {
    const { t } = useTranslation();
    const shows = triggerKind === 'agent_call' && live.kind === 'live' && live.pendingChanges > 0 && !live.managed && !!onPublish;
    const bindings = useAgentBindings(automationId, { enabled: shows });
    if (!shows || !onPublish) return null;
    const names = (bindings.data?.bindings || []).map((b) => b.name).filter((n): n is string => !!n);
    const version = live.liveVersion ?? '';
    return (
        <div data-testid="agent-live-hint" className="flex items-center gap-2 flex-wrap px-3.5 py-1.5 bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] border-b border-[var(--border-default)] text-[12px] text-[var(--text-secondary)]">
            <Bot size={13} aria-hidden />
            <span>
                {names.length
                    ? t('automation_agent_calls.live_hint_named', '{agents} still uses the live version (v{version}). Your changes reach colleagues once you make them live.', { agents: names.join(', '), version })
                    : t('automation_agent_calls.live_hint', 'The agent still uses the live version (v{version}). Your changes reach colleagues once you make them live.', { version })}
            </span>
            <button type="button" onClick={() => onPublish()} disabled={busy} className="inline-flex items-center gap-1 font-semibold text-[var(--accent-primary)] hover:underline disabled:opacity-50">
                <Upload size={12} aria-hidden />
                {t('automations.header.make_live', 'Make v{version} live', { version: live.workingVersion ?? '' })}
            </button>
        </div>
    );
}
