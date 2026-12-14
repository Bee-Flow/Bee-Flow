import { useEffect, useMemo } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { runsKeys } from '@/api/queries/automation/runs';
import useRunStream from '@/components/admin/Studio/Executions/useRunStream';

interface Scope {
    active: boolean;
    automationId: string;
    shownRunId: string | null;
}

// A burst can include two events per step and events for other runs.
// Keep one trailing read, scoped to this automation and the visible detail.
export function historyUpdates(client: QueryClient, { automationId, shownRunId, active }: Scope) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let summary = false;
    let timeline = false;
    let paused = !active;
    let reading = false;
    const schedule = () => {
        if (reading || timer || paused) return;
        timer = setTimeout(() => { void flush(); }, 600);
    };
    const flush = async () => {
        timer = null;
        const showStep = timeline;
        const listChanged = summary;
        summary = false;
        timeline = false;
        reading = true;
        const refresh = (queryKey: readonly unknown[]) => client.invalidateQueries({ queryKey }, { cancelRefetch: false });
        const reads = [];
        if (listChanged) reads.push(refresh(['automation-runs', 'list', automationId]));
        if (showStep && shownRunId) {
            if (listChanged) reads.push(refresh(runsKeys.run(shownRunId)));
            reads.push(refresh(runsKeys.steps(shownRunId)));
        }
        try {
            await Promise.all(reads);
        } finally {
            reading = false;
            if (summary || timeline) schedule();
        }
    };
    return {
        listen() {
            paused = !active;
            return () => {
                if (timer) clearTimeout(timer);
                timer = null;
                paused = true;
            };
        },
        resume() { summary = timeline = true; schedule(); },
        event(type: string, data: unknown) {
            if (type === 'step.heartbeat') return;
            const id = data && typeof data === 'object' && 'runId' in data ? data.runId : null;
            if (!type.startsWith('step.')) summary = true;
            if (!id || id === shownRunId) timeline = true;
            if (summary || timeline) schedule();
        },
    };
}

export function useRunUpdates({ active, automationId, shownRunId }: Scope) {
    const client = useQueryClient();
    const updates = useMemo(() => historyUpdates(client, { active, automationId, shownRunId }), [client, active, automationId, shownRunId]);
    useEffect(() => updates.listen(), [updates]);
    useRunStream({ enabled: active, automationId, onResume: updates.resume, onEvent: updates.event });
}
