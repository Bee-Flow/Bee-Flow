/** @jsxImportSource vue */
import type { TranslateFn } from '@/hooks/useTranslation';
import { FOCUS_RING } from '@/ui/cx';
import { isImageAvatar, resolveAvatarSrc, pickAgentAvatar, type AgentAvatarSource } from '@/utils/agentAvatar';

export interface WelcomeAgent extends AgentAvatarSource {
    name?: string;
    description?: string;
    starter_prompts?: string[] | string | null;
    [key: string]: unknown;
}

export function AgentIntroduction(agent: WelcomeAgent | null | undefined, t: TranslateFn) {
    const avatar = pickAgentAvatar(agent);
    return (
        <>
            <div class="w-16 h-16 rounded-full flex items-center justify-center mb-4 overflow-hidden">
                {isImageAvatar(avatar) ? (
                    <img src={resolveAvatarSrc(avatar)} alt="" class="w-full h-full object-cover" />
                ) : avatar ? (
                    <span class="text-3xl filter drop-shadow-md">{avatar}</span>
                ) : (
                    <span class="text-2xl font-bold">{agent?.name?.[0]?.toUpperCase()}</span>
                )}
            </div>
            <h1 class="text-2xl font-bold text-[var(--text-primary)] mb-2 tracking-tight">
                {agent?.name}
            </h1>
            <p class="text-[var(--text-secondary)] mb-8 max-w-lg leading-relaxed text-sm">
                {agent?.description || t('chat.default_agent_description')}
            </p>
        </>
    );
}

// Older agents store the list as JSON. A damaged list must leave the composer usable.
function starterPrompts(value: WelcomeAgent['starter_prompts']): string[] {
    try {
        const prompts: unknown = typeof value === 'string' ? JSON.parse(value || '[]') : value;
        return Array.isArray(prompts) ? prompts.filter((prompt): prompt is string => typeof prompt === 'string') : [];
    } catch {
        return [];
    }
}

export function AgentStarters(value: WelcomeAgent['starter_prompts'], onSendMessage?: (prompt: string) => void) {
    const prompts = starterPrompts(value);
    if (!prompts.length) return <></>;
    return (
        <div class="w-full flex flex-col sm:flex-row sm:flex-wrap sm:justify-center gap-2 mb-8">
            {prompts.map((prompt, idx) => (
                <button
                    key={idx}
                    type="button"
                    onClick={() => onSendMessage?.(prompt)}
                    data-surface="subtle"
                    class={`text-left px-3.5 py-2 sm:py-1.5 rounded-2xl sm:rounded-full border border-[var(--border-subtle)] bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] transition-all flex items-center gap-2 group w-full sm:w-auto sm:max-w-full whitespace-normal sm:whitespace-nowrap ${FOCUS_RING}`}
                >
                    <span class="text-[12.5px] font-medium text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors">
                        {prompt}
                    </span>
                </button>
            ))}
        </div>
    );
}
