/**
 * The Cowork writes: pause/resume, run now, delete, and the compose → create
 * pair behind the composer. Each refreshes what it changed.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { useRef } from 'react';

import { composeCowork, createSchedule, deleteSchedule, resolveReview, runNow, setScheduleActive, stopSchedule } from '../api/endpoints';
import { coworkKeys } from '../api/keys';
import { makePlan } from '../api/plan';
import { proposalFrom, type Proposal } from '../model/proposal';
import type { CoworkSetup } from '../model/setup';
import { startConfirmed, type Started } from '../model/start';
import type { ComposedCowork, ReviewAction } from '../model/types';

interface Handlers {
    onSuccess?: () => void;
    /** Gets what was thrown, so the screen can say it through describeError. */
    onError?: (error: Error) => void;
}

export function useToggleSchedule(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (active: boolean) => setScheduleActive(id, active),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedules });
        },
        onError: handlers.onError,
    });
}

export function useRunScheduleNow(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => runNow(id),
        onSuccess: () => {
            handlers.onSuccess?.();
            void queryClient.invalidateQueries({ queryKey: coworkKeys.runs(id) });
        },
        onError: handlers.onError,
    });
}

/** Stop what is on the go. The server ends a step first, so the schedule is read again until it is over. */
export function useStopSchedule(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => stopSchedule(id),
        onSuccess: () => {
            handlers.onSuccess?.();
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.runs(id) });
        },
        onError: handlers.onError,
    });
}

export function useDeleteSchedule(id: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: () => deleteSchedule(id),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedules });
            handlers.onSuccess?.();
        },
        onError: handlers.onError,
    });
}

/**
 * Turn a brief into a proposal to confirm. The web's degradation, kept: a
 * compose failure falls back to the user's own words rather than losing them.
 */
export function useComposeCowork(onProposal: (proposal: Proposal) => void) {
    return useMutation({
        mutationFn: async (text: string) => {
            let spec: ComposedCowork | null = null;
            try {
                spec = await composeCowork(text);
            } catch {
                spec = null;
            }
            return proposalFrom(text, spec);
        },
        onSuccess: onProposal,
    });
}

/** Create the confirmed schedule. Nothing exists until this runs. */
export function useCreateSchedule(onCreated: (started: Started) => void) {
    const queryClient = useQueryClient();
    const request = useRef<{ proposal: Proposal; key: string } | null>(null);
    return useMutation({
        mutationFn: async ({ proposal: p, setup }: { proposal: Proposal; setup: CoworkSetup }) => {
            if (!p.payload) throw new Error('Could not work out when this should run.');
            if (request.current?.proposal !== p) request.current = { proposal: p, key: Crypto.randomUUID() };
            const { key } = request.current;
            return startConfirmed({ ...p.payload, setup }, body => createSchedule(body, key), makePlan);
        },
        onSuccess: (started) => {
            onCreated(started);
            void queryClient.invalidateQueries({ queryKey: ['cowork'] });
        },
    });
}

/** Handle the review a run waits on. Its history, the schedule and "Waiting for you" all changed. */
export function useResolveReview(id: string, runId: string, handlers: Handlers = {}) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (v: { action: ReviewAction; answer?: string }) => resolveReview(id, runId, v.action, v.answer),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: coworkKeys.runs(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.schedule(id) });
            void queryClient.invalidateQueries({ queryKey: coworkKeys.needsYou });
            handlers.onSuccess?.();
        },
        onError: handlers.onError,
    });
}
