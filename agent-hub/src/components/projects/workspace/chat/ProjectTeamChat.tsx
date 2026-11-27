// One team chat inside a project: people talk to each other, and Bee (or the
// chat's agent) joins when "Bee answers…" says so. Its header is the page
// header (the breadcrumb is the one way back), its message box the chat's
// standard composer, and its source bar the project items the chat mentions. Messages are
// stored encrypted with the project key; this view only ever sees them
// through the chat endpoints, which refuse anyone outside the project.

import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Lock, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { discardPendingMessage, newClientMsgId, useAskAiAboutMessage, useLoadOlderMessages, useProjectChatQuery, useSendTeamChatMessage, useTeamChatAgents, useUpdateProjectChat, type PendingTeamChatMessage, type SendTeamChatMessage, type TeamChat, type TeamChatAiResult, type TeamChatMessage, type TeamChatRef } from '@/api/queries/projectChats';
import { useTeamChatMessages } from '@/api/queries/useTeamChatMessages';
import { useProjectMembersQuery, useProjectResourcesQuery, type Project, type ProjectMembers, type ProjectRole } from '@/api/queries/projects';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { toast } from '@/components/shared/Toast';
import { projectErrorText } from '../projectErrorText';
import { useProjectLive } from '../ProjectLiveContext';
import type { TaskLink } from '@/api/queries/projectTasks';
import { useProjectTasksQuery } from '@/api/queries/projectTasks';
import type { WorkspaceUser } from '../types';
import { GhostButton, LoadingRow, Notice, SecondaryButton } from '../workspaceUi';
import type { BaseMessageContext } from './ChatMessageList';
import ConnectionBand from '../ConnectionBand';
import { beeAnswersText, effectiveMode } from './BeeAnswersDialog';
import TeamChatComposer, { type ChatSourceRef, type ComposerDraft } from './TeamChatComposer';
import { takeFirstAnswer } from './firstAnswer';
import ChatMessageList from './ChatMessageList';
import ChatSearchBar from './ChatSearchBar';
import { useChatPeople } from './chatPeople';
import { BEE_ALIASES, BEE_TOKEN, type MentionCandidate } from './mentions';
import { excerptOf } from './messageGroups';
import TeamChatHeader from './TeamChatHeader';
import ThreadPanel from './ThreadPanel';
import TypingIndicator from './TypingIndicator';
import { draftKey } from './drafts';
import { aiToneFor, projectIcon } from '../projectVisuals';
import useChatSearch from './useChatSearch';
import { useChatTier } from './useChatTier';
import { useTeamChatLive, type TeamChatAiProblem } from './useTeamChatLive';

export interface ProjectTeamChatProps {
    projectId: string;
    project?: Project;
    role: ProjectRole;
    currentUser: WorkspaceUser | null;
    chatId: string;
    onBack: () => void;
    /** The app's navigation, for the link to one's own AI settings and the Projects crumb. */
    onNavigate?: (page: string) => void;
    /** The project's Overview (the project's crumb in the chat's header). */
    onOpenProject?: () => void;
    /** Opens a tagged document or notebook. */
    onOpenItem?: (ref: TeamChatRef) => void;
    /** Opens the task form with these links (the chat, or a thread of it) and a title to start from. */
    onCreateTask?: (links: TaskLink[], title: string, description?: string) => void;
    /** A thread to open with the chat (a task's link to a thread). */
    initialThreadId?: string | null;
}

/** What to tell the author when the AI will not answer their message, if anything. */
function aiResultNotice(ai: TeamChatAiResult, askedAi: boolean, t: TranslateFn): string | null {
    if (ai.status === 'busy') return t('project_chat.ai_busy', 'Bee is still answering an earlier message. Ask again when it is done.');
    if (ai.status !== 'skipped') return null;
    if (ai.reason === 'limit') return t('project_chat.ai_limit', 'Bee did not answer: the AI usage limit has been reached.');
    if (ai.reason === 'unavailable' || ai.reason === 'no_model') return t('project_chat.ai_unavailable', 'Bee is not available right now, so it did not answer.');
    if (ai.reason === 'ai_off' && askedAi) return t('project_chat.ai_off_notice', 'Bee is off in this chat. Turn it on at the top to ask it something.');
    if (ai.reason === 'ai_mode_not_allowed') return t('project_chat.ai_mode_withdrawn_notice', 'Your organisation no longer lets Bee answer every message here. Mention @Bee to ask it.');
    return null;
}

/** A message the AI was not asked about, and how to ask it after all. */
interface AskLater { messageId: string; modelTier: string | null }
interface SenderNotice { text: string; threadId: string | null; askLater?: AskLater }

/**
 * Worth the hint "the AI only answers when you ask it": a question, or anything
 * said while nobody else is in the project to answer it.
 */
function wantsAnswer(content: string, alone: boolean): boolean {
    return alone || content.includes('?');
}

/** True when the project is known to hold nobody but the reader (no colleague, no group). */
function aloneIn(members: ProjectMembers | undefined, me: string | null): boolean {
    if (!members || !me) return false;
    return members.ownerId === me && members.members.every(m => m.sharedWithType === 'user' && m.sharedWithId === me);
}

/** Send, resend and discard, and what the AI said about the message. */
function useSender(projectId: string, chat: TeamChat, currentUserId: string | null, setAnswering: (on: boolean) => void, alone: boolean) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const { mutateAsync } = useSendTeamChatMessage(projectId, chat.id, currentUserId);
    const askAbout = useAskAiAboutMessage(projectId, chat.id);
    // The notice belongs to where the message was written: the chat, or one thread of it.
    const [notice, setNotice] = useState<SenderNotice | null>(null);

    const applyAi = useCallback((ai: TeamChatAiResult, askedAi: boolean, threadId: string | null) => {
        if (ai.status === 'queued') { setAnswering(true); return; }
        const text = aiResultNotice(ai, askedAi, t);
        setNotice(text ? { text, threadId } : null);
    }, [setAnswering, t]);

    const run = useCallback((vars: SendTeamChatMessage) => {
        setNotice(null);
        mutateAsync(vars).then(({ ai, message }) => {
            const threadId = vars.threadId ?? null;
            if (ai.status === 'skipped' && ai.reason === 'not_mentioned' && wantsAnswer(vars.content, alone)) {
                setNotice({ text: t('project_chat_hints.only_when_asked', 'Bee only answers when you ask it.'), threadId, askLater: { messageId: message.id, modelTier: vars.modelTier ?? null } });
                return;
            }
            applyAi(ai, vars.askAi, threadId);
        }).catch(() => { /* the message itself shows "not sent" with a retry */ });
    }, [mutateAsync, applyAi, alone, t]);

    const askNow = useCallback((pending: SenderNotice) => {
        if (!pending.askLater) return;
        setNotice(null);
        askAbout.mutateAsync(pending.askLater)
            .then(ai => applyAi(ai, true, pending.threadId))
            .catch(() => setNotice({ ...pending, text: t('project_chat_hints.ask_failed', 'Could not ask Bee. Try again.') }));
    }, [askAbout, applyAi, t]);

    const clearNotice = useCallback(() => setNotice(null), []);
    const retry = useCallback((p: PendingTeamChatMessage) => run({
        clientMsgId: p.clientMsgId, content: p.content, mentions: p.mentions, replyTo: p.replyTo, threadId: p.threadId, refs: p.refs, modelTier: p.modelTier, askAi: p.askAi,
    }), [run]);
    const discard = useCallback((p: PendingTeamChatMessage) => discardPendingMessage(qc, projectId, chat.id, p.clientMsgId), [qc, projectId, chat.id]);
    return {
        notice,
        applyAi,
        askNow,
        asking: askAbout.isPending,
        clearNotice,
        submit: (draft: ComposerDraft, replyTo: string | null, threadId: string | null = null) => run({ clientMsgId: newClientMsgId(), ...draft, replyTo, threadId }),
        retry,
        discard,
    };
}

function problemNotice(problem: TeamChatAiProblem, t: TranslateFn): string | null {
    if (problem === 'blocked') return t('project_chat.ai_blocked', 'Privacy protection stopped Bee from answering this message.');
    if (problem === 'failed') return t('project_chat.ai_failed', 'Bee could not answer. Try asking again.');
    return null;
}

const NO_MESSAGES: TeamChatMessage[] = [];

function useNames(projectId: string, chat: TeamChat, currentUser: WorkspaceUser | null, agents: { id: string; name?: string }[]) {
    const { t } = useTranslation();
    const people = useChatPeople(projectId, currentUser);
    const { data: resources } = useProjectResourcesQuery(projectId);
    const { data: taskData } = useProjectTasksQuery(projectId);
    return useMemo(() => {
        const nameOf = (id: string | null | undefined) => people.nameOf(id)
            || (id && id === currentUser?.id ? t('project_chat.you', 'You') : t('project_chat.someone', 'A member'));
        const assistantName = (agentId: string | null | undefined) => (agentId
            ? agents.find(a => a.id === agentId)?.name || t('project_chat.agent_fallback', 'Agent')
            : t('project_chat.ai_assistant', 'Bee'));
        const candidates: MentionCandidate[] = people.people
            .filter(p => p.id !== currentUser?.id)
            .map(p => ({ key: p.id, kind: 'user', label: p.name, token: p.name, userId: p.id, picture: p.avatar }));
        if (chat.aiMode !== 'off') {
            candidates.push({ key: 'ai', kind: 'ai', label: t('project_chat.ai_assistant', 'Bee'), token: BEE_TOKEN, aliases: BEE_ALIASES });
            const agentName = chat.agentId ? agents.find(a => a.id === chat.agentId)?.name : null;
            if (agentName) candidates.push({ key: `agent:${chat.agentId}`, kind: 'agent', label: agentName, token: agentName });
        }
        // Filed resources and work items can be tagged by name.
        const items: { ref: TeamChatRef; name: string }[] = [];
        for (const [kind, section] of [['document', resources?.documents], ['notebook', resources?.notebooks], ['meeting', resources?.meetings]] as const) {
            for (const it of section || []) {
                // A meeting note is listed by its title, the others by their name.
                const name = typeof it.name === 'string' ? it.name : typeof it.title === 'string' ? it.title : '';
                if (typeof it.id === 'string' && name.trim()) items.push({ ref: { kind, id: it.id }, name: name.trim() });
            }
        }
        const tasks = (taskData?.tasks || []).filter(item => !item.unreadable && item.title.trim());
        const titleCounts = new Map<string, number>();
        for (const item of tasks) titleCounts.set(item.title.toLocaleLowerCase(), (titleCounts.get(item.title.toLocaleLowerCase()) || 0) + 1);
        for (const item of tasks) {
            items.push({ ref: { kind: 'task', id: item.id }, name: item.title });
            candidates.push({ key: `task:${item.id}`, kind: 'task', label: item.title,
                token: titleCounts.get(item.title.toLocaleLowerCase())! > 1 ? `${item.title} (${item.id.slice(0, 6)})` : item.title,
                ref: { kind: 'task', id: item.id } });
        }
        for (const it of items) {
            if (it.ref.kind === 'task') continue;
            candidates.push({ key: `${it.ref.kind}:${it.ref.id}`, kind: it.ref.kind, label: it.name, token: it.name, ref: it.ref });
        }
        const refTitle = (ref: TeamChatRef) => items.find(i => i.ref.kind === ref.kind && i.ref.id === ref.id)?.name || '';
        return { nameOf, avatarOf: people.avatarOf, colorOf: people.colorOf, assistantName, candidates, refTitle, peopleCount: people.people.length, tokens: [BEE_TOKEN, ...BEE_ALIASES, ...candidates.map(c => c.token)] };
    }, [people, currentUser, agents, chat.aiMode, chat.agentId, resources, taskData, t]);
}

/** What the AI said about a message its author sent, with a way to dismiss it (and to ask it after all). */
function AiNotice({ text, onDismiss, onAsk, asking = false }: { text: string | null; onDismiss: () => void; onAsk?: () => void; asking?: boolean }) {
    const { t } = useTranslation();
    if (!text) return null;
    return (
        <div className="flex-shrink-0 px-4 pb-2">
            <Notice icon={Sparkles} tone={onAsk ? 'info' : 'warning'} role="status"
                action={<div className="flex gap-2">
                    {onAsk && <SecondaryButton busy={asking} onClick={onAsk}>{t('project_chat_hints.ask_ai', 'Ask Bee about this')}</SecondaryButton>}
                    <GhostButton onClick={onDismiss}>{t('project_chat.dismiss', 'Dismiss')}</GhostButton>
                </div>}>
                {text}
            </Notice>
        </div>
    );
}

function ReadOnlyBar({ chat, canEdit, projectId }: { chat: TeamChat; canEdit: boolean; projectId: string }) {
    const { t } = useTranslation();
    const update = useUpdateProjectChat(projectId, chat.id);
    const restore = canEdit && chat.archived
        ? <SecondaryButton busy={update.isPending} onClick={() => update.mutate({ archived: false }, { onError: e => toast.error(projectErrorText(t, e)) })}>
            {t('project_chat.unarchive', 'Restore from archive')}
        </SecondaryButton>
        : null;
    return (
        <div className="flex-shrink-0 px-4 pb-4" data-testid="team-chat-readonly">
            <Notice icon={Lock} action={restore}>
                {chat.archived
                    ? t('project_chat.archived_notice', 'This chat is archived. Restore it to post again.')
                    : t('project_chat.viewer_notice', 'You can read this chat. Only editors can post in it.')}
            </Notice>
        </div>
    );
}

/** Every project item this chat's messages mention, once, by the name the members know it under: the source bar. */
function sourcesOf(messages: TeamChatMessage[], refTitle: (ref: TeamChatRef) => string): ChatSourceRef[] {
    const seen = new Set<string>();
    const out: ChatSourceRef[] = [];
    for (const message of messages) {
        if (message.deleted) continue;
        for (const ref of message.refs || []) {
            const id = `${ref.kind}:${ref.id}`;
            const name = refTitle(ref);
            if (seen.has(id) || !name) continue;
            seen.add(id);
            out.push({ ref, name });
        }
    }
    return out;
}

/** Who reads along, and how to ask Bee, said once above the messages. */
function Intro({ chat, projectName }: { chat: TeamChat; projectName: string }) {
    const { t } = useTranslation();
    const mode = effectiveMode(chat);
    return (
        <p className="m-0 flex-shrink-0 px-4 pt-3 text-center text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid="team-chat-intro">
            {t('project_work.chats.intro_everyone', 'Everyone in {project} can read this chat.', { project: projectName })}{' '}
            {mode === 'off'
                ? t('project_work.chats.intro_bee_off', 'Bee does not answer here.')
                : t('project_work.chats.intro_ask_bee', 'Type @Bee to ask Bee.')}
        </p>
    );
}

function TeamChatView({ chat, projectId, project, role, currentUser, onBack, onNavigate, onOpenProject, onOpenItem, onCreateTask, initialThreadId, live }: ProjectTeamChatProps & {
    chat: TeamChat;
    live: ReturnType<typeof useTeamChatLive>;
}) {
    const { t } = useTranslation();
    const me = currentUser?.id || null;
    const canPost = role === 'owner' || role === 'editor';
    const { data: agents = [] } = useTeamChatAgents(projectId, canPost);
    const names = useNames(projectId, chat, currentUser, agents);
    const { typing, notifyTyping } = useProjectLive();
    const alone = aloneIn(useProjectMembersQuery(projectId).data, me);
    const sender = useSender(projectId, chat, me, live.setAnswering, alone);
    const [reply, setReply] = useState<TeamChatMessage | null>(null);
    const [threadId, setThreadId] = useState<string | null>(initialThreadId ?? null);
    const tier = useChatTier();
    const { applyAi, clearNotice } = sender;
    const messagesQuery = useTeamChatMessages(projectId, chat.id);
    const allMessages = messagesQuery.data?.messages || NO_MESSAGES;
    const older = useLoadOlderMessages(projectId, chat.id);
    const [searchOpen, setSearchOpen] = useState(false);
    const search = useChatSearch(allMessages);
    const [prefill, setPrefill] = useState<{ text: string; nonce: number } | null>(null);
    const [editRequest, setEditRequest] = useState<{ messageId: string; nonce: number } | null>(null);
    const [beeAnswersOpen, setBeeAnswersOpen] = useState(false);
    const chatSources = useMemo(() => sourcesOf(allMessages, names.refTitle), [allMessages, names.refTitle]);
    // "Bee answers: when mentioned" in the composer's Tools menu opens the same dialog as the chat's menu.
    const toolRows = useMemo(() => [{
        id: 'bee-answers', icon: Sparkles, onSelect: () => setBeeAnswersOpen(true),
        label: t('project_work.chats.bee_answers_option', 'Bee answers: {when}', { when: beeAnswersText(effectiveMode(chat), t) }),
    }], [chat, t]);
    // The unread count only rides along from the chats list (the detail answer never carries it), so keep the one seen at open.
    const [unreadAtOpen] = useState(() => (typeof chat.unread === 'number' ? chat.unread : 0));
    // ArrowUp in an empty composer edits the latest message of your own.
    const onEditLastOwn = useCallback(() => {
        const last = [...allMessages].reverse().find(m => !m.threadId && m.authorKind === 'user' && m.authorUserId === me && !m.deleted);
        if (last) setEditRequest({ messageId: last.id, nonce: Date.now() });
    }, [allMessages, me]);

    // What Bee said about the first message that created this chat (the form that made it is gone).
    useEffect(() => {
        const first = takeFirstAnswer(chat.id);
        if (first) applyAi(first.ai, first.askedAi, null);
    }, [chat.id, applyAi]);
    // An "ask again when it is done" (or any other) notice is about a turn that is over once the AI finishes.
    const wasAnswering = useRef(false);
    useEffect(() => {
        if (wasAnswering.current && !live.ai.answering) clearNotice();
        wasAnswering.current = live.ai.answering;
    }, [live.ai.answering, clearNotice]);

    const projectColor = project?.color;
    const projectIconName = project?.icon;
    const hasProject = !!project;
    const base = useMemo<BaseMessageContext>(() => ({
        currentUserId: me, isProjectOwner: role === 'owner', canPost: canPost && !chat.archived,
        nameOf: names.nameOf, avatarOf: names.avatarOf, colorOf: names.colorOf, assistantName: names.assistantName, mentionTokens: names.tokens,
        onReply: setReply, onOpenThread: (m) => setThreadId(m.id),
        onCreateTask: onCreateTask ? (m) => onCreateTask(
            [m.threadId ? { kind: 'thread', id: m.threadId, chatId: chat.id } : { kind: 'chat', id: chat.id }],
            excerptOf(m.content, 120), m.content,
        ) : undefined, refTitle: names.refTitle, onOpenRef: onOpenItem,
        aiTone: aiToneFor(projectColor), aiIcon: hasProject ? projectIcon(projectIconName) : undefined, onRetry: sender.retry, onDiscard: sender.discard,
        onShowAiSettings: onNavigate ? () => onNavigate('settings/memory') : undefined,
        highlight: searchOpen && search.query.trim() ? { query: search.query.trim(), activeMessageId: search.activeId } : undefined,
        editRequest,
    }), [me, role, canPost, chat.archived, chat.id, projectColor, projectIconName, hasProject, names, sender.retry, sender.discard, onNavigate, onOpenItem, onCreateTask,
        searchOpen, search.query, search.activeId, editRequest]);
    // Inside a thread there is no second thread and no quoting.
    const threadBase = useMemo<BaseMessageContext>(() => ({ ...base, onReply: undefined, onOpenThread: undefined }), [base]);

    const typers = (typing[chat.id] || []).map(id => names.nameOf(id));
    const mainNotice = sender.notice?.threadId ? null : sender.notice?.text || problemNotice(live.ai.problem, t);
    const threadNotice = threadId && sender.notice?.threadId === threadId ? sender.notice.text : null;
    const pending = sender.notice;
    const onAsk = pending?.askLater && canPost && !chat.archived && chat.aiMode !== 'off' ? () => sender.askNow(pending) : undefined;
    const replyChip = reply ? {
        author: reply.authorKind === 'assistant' ? names.assistantName(reply.agentId) : names.nameOf(reply.authorUserId),
        excerpt: excerptOf(reply.content),
    } : null;

    const dismissNotice = () => { clearNotice(); live.setAnswering(false); };
    const typingLine = <TypingIndicator names={typers} aiAnswering={live.ai.answering} aiName={names.assistantName(chat.agentId)} />;
    const writable = canPost && !chat.archived;
    return (
        <div className="relative h-full flex min-h-0 bg-[var(--bg-primary)]" data-testid="project-team-chat">
            <div className="flex-1 min-w-0 flex flex-col min-h-0">
                <TeamChatHeader projectId={projectId} project={project} chat={chat} role={role} currentUserId={me} agents={agents} peopleCount={names.peopleCount}
                    onBack={onBack} onOpenProject={onOpenProject} onOpenProjects={onNavigate ? () => onNavigate('projects') : undefined} onDeleted={onBack}
                    onCreateTask={onCreateTask ? () => onCreateTask([{ kind: 'chat', id: chat.id }], chat.title || '') : undefined}
                    onToggleSearch={() => setSearchOpen(o => !o)} searchOpen={searchOpen} beeAnswersOpen={beeAnswersOpen} onBeeAnswers={setBeeAnswersOpen} />
                {project && <Intro chat={chat} projectName={project.name} />}
                {searchOpen && (
                    <ChatSearchBar search={search} hasOlder={!!messagesQuery.data?.hasOlder} loadingOlder={older.isPending}
                        onLoadOlder={() => older.mutate(undefined, { onError: () => toast.error(t('project_chat.older_failed', 'Could not load earlier messages.')) })}
                        onClose={() => setSearchOpen(false)} />
                )}
                <ChatMessageList projectId={projectId} chatId={chat.id} base={base} footer={live.threadId ? undefined : typingLine}
                    unreadCount={unreadAtOpen} onStarter={writable ? text => setPrefill({ text, nonce: Date.now() }) : undefined} />
                <AiNotice text={mainNotice} onDismiss={dismissNotice} onAsk={sender.notice?.threadId ? undefined : onAsk} asking={sender.asking} />
                <ConnectionBand className="px-3 pb-2" />
                {writable ? (
                    <TeamChatComposer draftKey={draftKey(me, chat.id)} candidates={names.candidates} aiEnabled={chat.aiMode !== 'off'} reply={replyChip} tier={tier}
                        currentUser={currentUser} sources={chatSources} onOpenSource={onOpenItem} toolRows={toolRows}
                        onCancelReply={() => setReply(null)} onTyping={() => notifyTyping(chat.id)} onEditLastOwn={onEditLastOwn} prefill={prefill}
                        onSend={(draft) => { sender.submit(draft, reply?.id || null); setReply(null); }} />
                ) : <ReadOnlyBar chat={chat} canEdit={canPost} projectId={projectId} />}
            </div>
            {threadId && (
                <ThreadPanel key={threadId} projectId={projectId} chatId={chat.id} threadId={threadId} base={threadBase} canPost={writable}
                    footer={live.threadId === threadId ? typingLine : undefined} notice={<AiNotice text={threadNotice} onDismiss={dismissNotice} onAsk={threadNotice ? onAsk : undefined} asking={sender.asking} />} onClose={() => setThreadId(null)}
                    onCreateTask={onCreateTask && writable ? () => onCreateTask([{ kind: 'thread', id: threadId, chatId: chat.id }], chat.title || '') : undefined}
                    composer={{
                        candidates: names.candidates, aiEnabled: chat.aiMode !== 'off', tier, currentUser, onTyping: () => notifyTyping(chat.id),
                        draftKey: draftKey(me, chat.id, threadId),
                        onSend: (draft) => sender.submit(draft, null, threadId),
                    }} />
            )}
        </div>
    );
}

function Unavailable({ error, onBack, onRetry }: { error: Error | null; onBack: () => void; onRetry?: () => void }) {
    const { t } = useTranslation();
    const missing = !error || (error instanceof ApiError && (error.status === 404 || error.status === 403));
    return (
        <div className="p-6 max-w-xl" data-testid="team-chat-unavailable">
            <Notice tone="warning" icon={AlertTriangle} role="alert"
                action={<div className="flex gap-2">
                    {!missing && onRetry && <GhostButton onClick={onRetry}>{t('project_chat.retry', 'Try again')}</GhostButton>}
                    <SecondaryButton onClick={onBack}>{t('project_chat.back_to_chats', 'Back to chats')}</SecondaryButton>
                </div>}>
                {missing
                    ? t('project_chat.chat_gone', 'This chat was deleted, or you no longer have access to it.')
                    : t('project_chat.chat_failed', 'Could not load this chat.')}
            </Notice>
        </div>
    );
}

export default function ProjectTeamChat(props: ProjectTeamChatProps) {
    const { t } = useTranslation();
    const query = useProjectChatQuery(props.projectId, props.chatId);
    const live = useTeamChatLive(props.projectId, props.chatId);
    if (live.gone) return <Unavailable error={null} onBack={props.onBack} />;
    if (!query.data) {
        return query.isError
            ? <Unavailable error={query.error} onBack={props.onBack} onRetry={() => query.refetch()} />
            : <LoadingRow label={t('project_chat.loading_chat', 'Loading chat…')} />;
    }
    return <TeamChatView {...props} chat={query.data} live={live} />;
}
