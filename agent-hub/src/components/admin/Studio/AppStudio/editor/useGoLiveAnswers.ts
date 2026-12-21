// What the publish dialog keeps for the check before publication (tests/GoLiveTab.tsx): the
// acknowledgements and reasons the owner gave, the view a refused publication carried, and
// whether Publish can be pressed. Its own hook so PublishModal stays a payload and an answer.

import { useState } from 'react';
import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorBodyRecord, messageOf } from '@/utils/caughtError';
import { answersOf, goLiveApi } from '../tests/goLiveApi';
import type { GoLiveAnswers, GoLiveApi, GoLiveView, PublicationCheck } from '../tests/goLiveApi';

/** The view of a refusal the check gave (409 golive.*), or null for any other failure. */
export function goLiveRefusalOf(err: unknown): GoLiveView | null {
    const body = errorBodyRecord(err);
    const code = typeof body?.code === 'string' ? body.code : '';
    if (!code.startsWith('golive.') || !body?.goLive || typeof body.goLive !== 'object') return null;
    return body.goLive as GoLiveView;
}

/** A publication that waits for its check (202 golive.pending). */
export function isGoLivePending(res: unknown): boolean {
    return !!res && typeof res === 'object' && (res as { code?: unknown }).code === 'golive.pending';
}

export function useGoLiveAnswers(appId: string | undefined, open: boolean, t: TranslateFn, check: string, api: GoLiveApi = goLiveApi) {
    const [acks, setAcks] = useState<Set<string>>(() => new Set());
    const [reasons, setReasons] = useState<Record<string, string>>({});
    const [refused, setRefused] = useState<GoLiveView | null>(null);
    const [asking, setAsking] = useState(false);

    // Drop answers before rendering a new audience, test revision or opening of the dialog.
    const [seen, setSeen] = useState({ open, appId, check });
    if (seen.open !== open || seen.appId !== appId || seen.check !== check) {
        setSeen({ open, appId, check });
        setAcks(new Set());
        setReasons({});
        setRefused(null);
    }
    const onAck = (key: string, on: boolean) => setAcks((prev) => {
        const next = new Set(prev);
        if (on) next.add(key); else next.delete(key);
        return next;
    });
    const onReason = (key: string, reason: string) => setReasons((prev) => ({ ...prev, [key]: reason }));
    // Only what was answered: a publication without answers sends the payload as it was.
    const answers = (): Partial<GoLiveAnswers> => {
        const a = answersOf(acks, reasons);
        return { ...(a.goLiveAcks.length ? { goLiveAcks: a.goLiveAcks } : {}), ...(a.removedNameReasons.length ? { removedNameReasons: a.removedNameReasons } : {}) };
    };
    // Under block the lines wait for a second person: Publish stays off, "Publish anyway…" asks.
    const needsSecond = refused?.outcome === 'needs_second_person';

    /** Asks the other builders about `keys` (the preview's lines), else about the refusal's. */
    const askSecondPerson = async (keys?: string[], publication?: PublicationCheck) => {
        const asked = keys ?? refused?.missingAcks ?? [];
        if (!appId || !asked.length || asking) return;
        setAsking(true);
        try {
            await api.askSecondPerson(appId, asked, undefined, undefined, publication);
            toast.success(t('studio_tests.golive_ask_sent', 'The other builders of this app are asked to acknowledge.'));
        } catch (err) {
            toast.error(messageOf(err, t('studio_tests.golive_ask_failed', 'Could not ask a second person.')));
        } finally {
            setAsking(false);
        }
    };

    /** The view of a refusal of the check: it wins over the preview until the dialog opens again. */
    const takeRefusal = (view: GoLiveView) => setRefused(view);
    /** The draft changed since the refusal (its code was built again): the check is read afresh. */
    const clearRefusal = () => setRefused(null);

    return { acks, reasons, refused, onAck, onReason, answers, needsSecond, asking, askSecondPerson, takeRefusal, clearRefusal };
}
