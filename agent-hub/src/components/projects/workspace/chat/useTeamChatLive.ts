// The live side of team chats, fed by the project page's one feed
// (ProjectLiveContext). The provider already marks every `chats` query stale
// on a chat event; what it cannot know is which ONE message someone edited,
// whether the AI is busy in a chat, or that the open chat was deleted. That
// is what these hooks add.

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { refreshTeamChatMessage, useProjectChatQuery } from '@/api/queries/projectChats';
import { teamChatKeys } from '@/api/queries/useTeamChatMessages';
import { useProjectLive, type ProjectLiveEvent } from '../ProjectLiveContext';

/** After this long without a "finished" event an AI turn is assumed over. */
const AI_ANSWER_TIMEOUT_MS = 180_000;

/** The team chat an event is about, or null. */
function chatIdOfEvent(event: ProjectLiveEvent): string | null {
    const fromPayload = event.payload?.chatId;
    if (typeof fromPayload === 'string' && fromPayload) return fromPayload;
    if (event.targetType === 'project_chat' || event.targetType === 'chat') return event.targetId || null;
    return null;
}

/** Why the last AI turn produced no answer: an error, or privacy protection stopping it. */
export type TeamChatAiProblem = 'failed' | 'blocked' | null;
type TeamChatAiPhase = 'preparing' | 'answering';
export interface TeamChatAiState { answering: boolean; problem: TeamChatAiProblem; phase?: TeamChatAiPhase }

const problemOf = (status: unknown): TeamChatAiProblem => (status === 'failed' || status === 'blocked' ? status : null);

interface EventContext {
    qc: QueryClient;
    projectId: string;
    chatId: string;
    setAnswering: (answering: boolean, problem?: TeamChatAiProblem, phase?: TeamChatAiPhase) => void;
    setGone: (gone: boolean) => void;
}

type Handler = (ctx: EventContext, payload: Record<string, unknown>) => void;

const refreshOne: Handler = ({ qc, projectId, chatId }, payload) => {
    const seq = Number(payload.seq);
    refreshTeamChatMessage(qc, projectId, chatId, Number.isFinite(seq) ? seq : null).catch(() => {});
};

const HANDLERS: Record<string, Handler> = {
    'chat.message.created': ({ qc, projectId, chatId, setAnswering }, payload) => {
        if (payload.authorKind === 'assistant') setAnswering(false);
        // Pull what is new; an in-flight sync already does, so do not restart it.
        qc.invalidateQueries({ queryKey: teamChatKeys.messages(projectId, chatId), exact: true }, { cancelRefetch: false });
    },
    'chat.message.updated': refreshOne,
    'chat.message.deleted': refreshOne,
    'chat.ai.started': ({ setAnswering }) => setAnswering(true, null, 'preparing'),
    'chat.ai.progress': ({ setAnswering }, payload) => {
        if (payload.status === 'answering') setAnswering(true, null, 'answering');
    },
    'chat.ai.finished': ({ setAnswering }, payload) => setAnswering(false, problemOf(payload.status)),
    'chat.deleted': ({ setGone }) => setGone(true),
    'chat.updated': ({ qc, projectId, chatId }) => {
        qc.invalidateQueries({ queryKey: teamChatKeys.detail(projectId, chatId), exact: true });
    },
};

/** Live state of one open team chat. */
export function useTeamChatLive(projectId: string, chatId: string) {
    const qc = useQueryClient();
    const { subscribe } = useProjectLive();
    const snapshot = useProjectChatQuery(projectId, chatId);
    const [ai, setAi] = useState<TeamChatAiState>({ answering: false, problem: null });
    const [gone, setGone] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const detailKey = useMemo(() => teamChatKeys.detail(projectId, chatId), [projectId, chatId]);

    const setAnswering = useCallback((answering: boolean, problem: TeamChatAiProblem = null, phase?: TeamChatAiPhase) => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = answering ? setTimeout(() => { void qc.invalidateQueries({ queryKey: detailKey }); }, AI_ANSWER_TIMEOUT_MS) : null;
        setAi(prev => ({ answering, problem, phase: answering ? phase ?? prev.phase : undefined }));
    }, [qc, detailKey]);

    // The detail snapshot says whether a turn runs; an idle one keeps what the
    // last turn ended with, or the refetch a "finished" event triggers would
    // wipe "the AI could not answer" a moment after showing it.
    useEffect(() => {
        if (!snapshot.data?.aiState) return;
        if (snapshot.data.aiState.status === 'running') { setAnswering(true); return; }
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setAi(prev => (prev.answering ? { answering: false, problem: prev.problem } : prev));
    }, [snapshot.dataUpdatedAt, snapshot.data?.aiState, setAnswering]);
    useEffect(() => {
        const refresh = () => { void qc.invalidateQueries({ queryKey: detailKey }); };
        const poll = setInterval(refresh, 15000);
        window.addEventListener('online', refresh);
        return () => { clearInterval(poll); window.removeEventListener('online', refresh); };
    }, [qc, detailKey]);

    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

    useEffect(() => subscribe((kind, event) => {
        const handler = HANDLERS[kind];
        if (!handler || chatIdOfEvent(event) !== chatId) return;
        handler({ qc, projectId, chatId, setAnswering, setGone }, event.payload || {});
        if (kind === 'chat.ai.started' || kind === 'chat.ai.finished') {
            void qc.invalidateQueries({ queryKey: detailKey, exact: true });
        }
    }), [subscribe, qc, projectId, chatId, setAnswering, detailKey]);

    return { ai, gone, setAnswering, threadId: snapshot.data?.aiState?.threadId ?? null };
}

const STARTS = new Set(['chat.ai.started', 'run.started']);
const ENDS = new Set(['chat.ai.finished', 'run.finished']);

/** Ids of the team chats and shared AI chats the AI is answering in right now. */
export function useAnsweringIds(): ReadonlySet<string> {
    const { subscribe } = useProjectLive();
    const [started, setStarted] = useState<ReadonlyMap<string, number>>(new Map());

    useEffect(() => subscribe((kind, event) => {
        if (!STARTS.has(kind) && !ENDS.has(kind)) return;
        const id = kind.startsWith('chat.') ? chatIdOfEvent(event) : (event.targetId || event.conversationId || null);
        if (!id) return;
        setStarted((prev) => {
            const next = new Map(prev);
            if (STARTS.has(kind)) next.set(String(id), Date.now());
            else next.delete(String(id));
            return next;
        });
    }), [subscribe]);

    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!started.size) return undefined;
        const tick = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(tick);
    }, [started]);

    const live = new Set<string>();
    for (const [id, at] of started) if (now - at < AI_ANSWER_TIMEOUT_MS || at > now) live.add(id);
    return live;
}
