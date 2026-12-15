import { useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/api/client';
import { useSaveServerSettings, type ServerSettings } from '@/api/queries/serverSettings';
import { selection, type BasicId, type Selections } from './basicChoices';

interface Draft {
    base: ServerSettings;
    picks: Selections;
}

type Refresh = () => Promise<ServerSettings | undefined>;

function useLeaveWarning(dirty: boolean) {
    useEffect(() => {
        if (!dirty) return;
        const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);
}

export function useBasicSettings(data: ServerSettings, refresh: Refresh, saved: (pending: boolean) => void) {
    const [draft, setDraft] = useState<Draft | null>(null);
    const [review, setReview] = useState<'idle' | 'review' | 'failed' | 'refreshing'>('idle');
    const save = useSaveServerSettings();
    const base = draft?.base ?? data;
    const { choices, changes, edits } = useMemo(() => selection(base, draft?.picks ?? {}), [base, draft]);
    const conflict = base.revision !== data.revision || (save.error instanceof ApiError && save.error.status === 409);
    const busy = save.isPending || review === 'refreshing';
    useLeaveWarning(changes.length > 0);

    function discard() {
        setDraft(null);
        setReview('idle');
        save.reset();
    }

    function choose(id: BasicId, option: string) {
        const picks = { ...draft?.picks, [id]: option };
        const proposed = selection(base, picks);
        if (!proposed.edits.length) return discard();
        if (!proposed.choices.find(c => c.id === id)?.changes.length) delete picks[id];
        setDraft({ base, picks });
    }

    async function compare() {
        if (!draft || busy) return;
        setReview('refreshing');
        const next = await refresh();
        if (!next) return setReview('failed');
        save.reset();
        const latest = selection(next, draft.picks);
        if (!latest.edits.length) return discard();
        setDraft({ base: next, picks: draft.picks });
        setReview('review');
    }

    function submit() {
        if (conflict || busy || !edits.length) return;
        save.mutate({ revision: base.revision, changes: edits }, {
            onSuccess: result => {
                const pending = result.settings.some(s => s.pending && edits.some(e => e.name === s.name));
                discard();
                saved(pending);
            },
        });
    }

    return { choices, changes, busy, choose, discard, submit, conflict, compare, review, failed: save.isError };
}

export type BasicState = ReturnType<typeof useBasicSettings>;
