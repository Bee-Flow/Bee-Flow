// "Bee answers…": how Bee takes part in one team chat, in one place (the
// chat's menu and the composer's Tools menu open it). When mentioned, when it
// can help, after every message, or never. A way the organisation does not
// allow is shown but cannot be picked (the chat's current one always can, so
// nothing changes under you). Editors choose; viewers read what was chosen.
//
// Also here: which agent answers in Bee's place, and why Bee is quiet for a
// while after "not helpful" feedback.

import { useId } from 'react';
import { useTeamChatAiPolicy, type TeamChat, type TeamChatAiMode, type TeamChatAiPolicy, type TeamChatPatch } from '@/api/queries/projectChats';
import useNow from '@/hooks/useNow';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { AgentSummary } from '../homeQueries';
import { SelectField } from '../workspaceUi';

/** The mode the chat acts in now: its own, or `mention` when the organisation withdrew it. */
export function effectiveMode(chat: Pick<TeamChat, 'aiMode' | 'effectiveAiMode'>): TeamChatAiMode {
    return chat.effectiveAiMode || chat.aiMode;
}

/** May this mode be picked now? The current one always may. */
function modeAllowed(mode: TeamChatAiMode, current: TeamChatAiMode, policy: TeamChatAiPolicy | null | undefined): boolean {
    if (mode === current || !policy) return true;
    if (mode === 'auto') return policy.autoAllowed;
    if (mode === 'always') return policy.alwaysAllowed;
    return true;
}

/** "Bee answers: when mentioned", as the menu rows and the intro line say it. */
export function beeAnswersText(mode: TeamChatAiMode, t: TranslateFn): string {
    if (mode === 'off') return t('project_work.chats.bee_never', 'never');
    if (mode === 'always') return t('project_work.chats.bee_always', 'after every message');
    if (mode === 'auto') return t('project_work.chats.bee_auto', 'when it can help');
    return t('project_work.chats.bee_mention', 'when mentioned');
}

function modeHint(mode: TeamChatAiMode, t: TranslateFn): string {
    if (mode === 'off') return t('project_work.chats.bee_never_hint', 'Bee stays out of this chat, also when someone types @Bee.');
    if (mode === 'always') return t('project_work.chats.bee_always_hint', 'Bee answers every message in this chat.');
    if (mode === 'auto') return t('project_work.chats.bee_auto_hint', 'Bee joins by itself when a question stays open, and when someone types @Bee.');
    return t('project_work.chats.bee_mention_hint', 'Bee answers when someone types @Bee.');
}

/** The ways on offer: the three of the design, and "after every message" where the organisation allows it or the chat is on it. */
function offeredModes(chat: TeamChat, policy: TeamChatAiPolicy | null): TeamChatAiMode[] {
    const modes: TeamChatAiMode[] = ['mention', 'auto', 'off'];
    if (chat.aiMode === 'always' || policy?.alwaysAllowed) modes.splice(2, 0, 'always');
    return modes;
}

function Notes({ chat }: { chat: TeamChat }) {
    const { t, locale } = useTranslation();
    const now = useNow(30000);
    const until = chat.autoPausedUntil ? Date.parse(chat.autoPausedUntil) : NaN;
    const paused = chat.aiMode === 'auto' && Number.isFinite(until) && until > now;
    const withdrawn = effectiveMode(chat) !== chat.aiMode;
    if (!paused && !withdrawn) return null;
    return (
        <div className={cx('mt-3 space-y-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
            {paused && (
                <p className="m-0" data-testid="team-chat-auto-paused">
                    {t('project_participation.paused_title', 'After "Not helpful" feedback Bee stopped joining by itself here. It joins again from {time}. You can still ask it with @Bee.', {
                        time: new Date(until).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
                    })}
                </p>
            )}
            {withdrawn && (
                <p className="m-0" data-testid="team-chat-mode-withdrawn">
                    {t('project_chat.ai_mode_withdrawn_title', 'Your organisation no longer allows this mode here, so Bee only answers when someone mentions it.')}
                </p>
            )}
        </div>
    );
}

function AgentChoice({ chat, agents, onChange }: { chat: TeamChat; agents: AgentSummary[]; onChange: (agentId: string | null) => void }) {
    const { t } = useTranslation();
    const id = useId();
    if (!agents.length && !chat.agentId) return null;
    const known = !chat.agentId || agents.some(agent => agent.id === chat.agentId);
    return (
        <div className="mt-4">
            <label htmlFor={id} className={cx('mb-1 block font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('project_chat.agent_label', 'Who answers')}</label>
            <SelectField id={id} value={chat.agentId || ''} onChange={event => onChange(event.target.value || null)}>
                <option value="">{t('project_chat.ai_assistant', 'Bee')}</option>
                {!known && <option value={chat.agentId || ''} disabled>{t('project_chat.agent_other', 'An agent chosen by a colleague')}</option>}
                {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name || agent.id}</option>)}
            </SelectField>
        </div>
    );
}

export default function BeeAnswersDialog({ projectId, chat, agents, canEdit, onChange, onClose }: {
    projectId: string; chat: TeamChat; agents: AgentSummary[]; canEdit: boolean;
    onChange: (patch: TeamChatPatch) => void; onClose: () => void;
}) {
    const { t } = useTranslation();
    const policy = useTeamChatAiPolicy(projectId);
    const name = useId();
    return (
        <Dialog open onClose={onClose} title={t('project_work.chats.bee_answers_title', 'When Bee answers in this chat')}
            description={canEdit ? undefined : t('project_work.chats.bee_answers_viewer', 'Editors of the project choose this.')}
            cancelLabel={t('ui_kit.close', 'Close')}>
            <fieldset className="m-0 flex flex-col gap-1 border-0 p-0" data-testid="bee-answers-choices">
                <legend className="sr-only">{t('project_work.chats.bee_answers_title', 'When Bee answers in this chat')}</legend>
                {offeredModes(chat, policy).map((mode) => {
                    const allowed = modeAllowed(mode, chat.aiMode, policy);
                    return (
                        <div key={mode} className={cx('flex items-start gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5', allowed && canEdit ? 'hover:bg-[var(--ui-bg-subtle)]' : 'opacity-60')}>
                            <input type="radio" id={`${name}-${mode}`} name={name} value={mode} checked={chat.aiMode === mode} disabled={!canEdit || !allowed}
                                aria-describedby={`${name}-${mode}-hint`}
                                onChange={() => onChange({ aiMode: mode })} className={cx('mt-1 accent-[var(--ui-primary)]', FOCUS_RING)} />
                            <span className="min-w-0">
                                <label htmlFor={`${name}-${mode}`} className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD, allowed && canEdit && 'cursor-pointer')}>
                                    {t('project_work.chats.bee_answers_option', 'Bee answers: {when}', { when: beeAnswersText(mode, t) })}
                                </label>
                                <span id={`${name}-${mode}-hint`} className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>
                                    {allowed ? modeHint(mode, t) : t('project_chat.ai_mode_not_allowed', 'Your organisation does not allow this')}
                                </span>
                            </span>
                        </div>
                    );
                })}
            </fieldset>
            <Notes chat={chat} />
            {canEdit && chat.aiMode !== 'off' && <AgentChoice chat={chat} agents={agents} onChange={agentId => onChange({ agentId })} />}
        </Dialog>
    );
}
