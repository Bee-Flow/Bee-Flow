/**
 * Talking to Bee about one task: the lines of this visit, the answer as it streams in, the sentence being typed, and
 * the change Bee works out when a reply asks for one. A failed message goes back to the box with the reason under it,
 * so sending it again does not show it twice. Leaving the screen stops the reply (the server stops the model then).
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { useTranslation } from '@/core/i18n';

import { usePlan } from './plan';
import { useProposals } from './proposals';
import { converse, requestChange } from '../api/conversation';
import { coworkKeys } from '../api/keys';
import { changeWay, failureLine, historyOf, notNowLine, type CoworkMessage, type CoworkReply } from '../model/conversation';
import { openRepairs } from '../model/proposals';

/** How many lines stay on screen. */
const KEPT = 40;

function useChange(id: string, say: (line: string) => void) {
    const t = useTranslation();
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (instruction: string) => requestChange(id, instruction),
        onSuccess: (outcome) => {
            if (outcome === 'ready') say(t('cowork_task.talk.change_ready', 'I worked your change out and tested it. Look at it and approve it: nothing changes before that.'));
        },
        onError: (error) => say(failureLine(error, t)),
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.proposals(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.plan(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
        },
    });
}

function useReply(id: string, setPartial: (text: string) => void) {
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), [id]);
    return useMutation({
        mutationFn: (body: { message: string; history: CoworkMessage[] }) => {
            controller.current = new AbortController();
            return converse(id, { ...body, view: 'overview' }, setPartial, controller.current.signal);
        },
        onSettled: () => setPartial(''),
    });
}

export function useTaskConversation(id: string, live: boolean) {
    const t = useTranslation();
    const [messages, setMessages] = useState<CoworkMessage[]>([]);
    const [text, setText] = useState('');
    const [partial, setPartial] = useState('');
    const [failure, setFailure] = useState('');
    const [responses, setResponses] = useState<string[]>([]);
    const add = (...lines: CoworkMessage[]) => setMessages((was) => [...was, ...lines].slice(-KEPT));
    const say = (line: string) => add({ role: 'assistant', text: line });
    const plan = usePlan(id).data;
    const openChange = openRepairs(useProposals(id).data).some((p) => p.reasonCode === 'owner_request');
    const change = useChange(id, say);
    const reply = useReply(id, setPartial);

    const answered = (answer: CoworkReply) => {
        setResponses(answer.responses);
        if (answer.answer) say(answer.answer);
        if (answer.action !== 'change' || !answer.instruction) return;
        const way = changeWay({ upToDate: plan?.upToDate, live, busy: change.isPending, openChange });
        if (way === 'request') change.mutate(answer.instruction);
        else say(notNowLine(way, t));
    };

    const send = (override?: string) => {
        const message = (override ?? text).trim();
        if (!message || reply.isPending) return;
        if (override === undefined) setText('');
        const line: CoworkMessage = { role: 'user', text: message };
        const history = historyOf(messages);
        add(line);
        setFailure('');
        setResponses([]);
        reply.mutate(
            { message, history },
            {
                onSuccess: answered,
                onError: (error) => {
                    setMessages((was) => was.filter((m) => m !== line));
                    setText((current) => current || message);
                    setFailure(failureLine(error, t));
                },
            },
        );
    };

    return {
        messages: partial ? [...messages, { role: 'assistant' as const, text: partial }] : messages,
        text,
        setText,
        send,
        failure,
        responses,
        sending: reply.isPending,
        changing: change.isPending,
    };
}
