import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorQueue } from '../EditorQueue';
import { extractFormState, buildPatch, deepEqual, carryPendingRows } from './settings/formState';
import type { SettingsFormProps } from './SettingsForm.types';

type Options = Pick<SettingsFormProps, 'step' | 'onPatch' | 'saving' | 'saveError' | 'embedded'>;

/** Share the latest field edits with manual actions, including during
 * the autosave debounce. The caller keys each editor by its step id. */
export default function useSettingsDraft({ step, onPatch, saving, saveError, embedded }: Options) {
    // Baseline ref tracks "what the server has". We diverge from baseline
    // when the user edits; we resync whenever the parent passes back step
    // content that matches a patch we just sent (= save round-tripped).
    //
    // The parent keys SettingsForm by step.id, so switching steps unmounts
    // this instance (with its closures over the OUTGOING step intact) and
    // mounts a fresh one — no in-component step-id transition to handle.
    const [baseline, setBaseline] = useState(() => extractFormState(step));
    const baselineRef = useRef(baseline);
    useEffect(() => { baselineRef.current = baseline; }, [baseline]);
    const [draft, setDraft] = useState(() => extractFormState(step));

    // Latest-state refs so the unmount flusher always sees the current
    // step+draft. Closures captured at mount would be stale.
    const onPatchRef = useRef(onPatch);
    const stepRef = useRef(step);
    const draftRef = useRef(draft);
    useLayoutEffect(() => { onPatchRef.current = onPatch; stepRef.current = step; draftRef.current = draft; });

    const dirty = useMemo(() => !deepEqual(draft, baseline), [draft, baseline]);
    // Adopt a server echo or a label written by chat only if the author
    // hasn't continued typing. A save must preserve unfilled rows too.
    useEffect(() => {
        const incoming = extractFormState(step);
        if (deepEqual(incoming, baselineRef.current)) return;
        const userHasEdits = !deepEqual(draftRef.current, baselineRef.current);
        baselineRef.current = incoming;
        setBaseline(incoming);
        // Adopt the incoming content, but never erase a row the user just
        // added and has not filled in yet — a blank document binding, an
        // approver seat naming nobody, a stage with no approvers. Those rows
        // exist only in the draft (buildPatch rightly drops them from every
        // save), so a save echo never carries them back; adopting the echo
        // verbatim is what made "Add a document" vanish a second after the
        // click.
        if (!userHasEdits) setDraft(carryPendingRows(incoming, draftRef.current));
    }, [step]);

    // A function value is an updater on the current value (and the whole
    // draft), for edits that must land after another one in the same event.
    const set = (k: string, v: unknown) => setDraft(d => ({ ...d, [k]: typeof v === 'function' ? v(d[k], d) : v }));
    const setNested = (parent: string, k: string, v: unknown) => setDraft(d => ({ ...d, [parent]: { ...(d[parent] || {}), [k]: v } }));

    const queue = useContext(EditorQueue);
    const editorQueue = embedded ? null : queue;
    const inFlight = useRef<{ draft: typeof draft; write: Promise<void> } | null>(null);
    const flushNow = useCallback(async () => {
        const sending = draftRef.current;
        if (inFlight.current?.draft === sending) return inFlight.current.write;
        if (deepEqual(sending, baselineRef.current)) return;
        const patch = buildPatch(stepRef.current, sending);
        // The draft can be ahead of the baseline in ways the wire cannot
        // say — pending rows buildPatch drops (a blank attachment binding, an
        // empty approver seat, a seatless stage). When the patch it builds is
        // the very patch the baseline would build, there is nothing to tell
        // the server: advance the baseline locally and keep the pending rows
        // where they are. Saving anyway is what used to erase them — the
        // save's echo came back without the row, read as fresh content over
        // an edit-free draft, and the content sync adopted it.
        if (deepEqual(patch, buildPatch(stepRef.current, baselineRef.current))) {
            baselineRef.current = sending;
            setBaseline(sending);
            return;
        }
        const write = Promise.resolve(onPatchRef.current?.(patch)).then(() => {
            baselineRef.current = sending;
            setBaseline(sending);
        });
        inFlight.current = { draft: sending, write };
        try {
            await write;
        } finally {
            if (inFlight.current?.write === write) inFlight.current = null;
        }
    }, []);

    useLayoutEffect(() => editorQueue?.attach({
        pending: () => deepEqual(draftRef.current, baselineRef.current) ? null : draftRef.current,
        flush: flushNow,
        // A deliberate discard must not be undone by the unmount flush.
        discard: () => { baselineRef.current = draftRef.current; },
    }), [editorQueue, flushNow]);

    // Background saves report failures through the drawer and the recovery
    // bar. Explicit test/publish/leave actions await flushNow and can stop.
    const onSave = useCallback(() => flushNow().catch(() => undefined), [flushNow]);

    const reset = () => setDraft(baseline);

    // Keep a single owner of the debounced server write. An inner form
    // must not replace the container in DraftQueue or leave the parent
    // one render behind when the author immediately starts a test.
    useLayoutEffect(() => {
        if (embedded && dirty) void onSave();
    }, [embedded, dirty, draft, onSave]);

    // Debounced auto-save — 600ms after user stops typing. After a save
    // failure we back off to 5s so a broken network doesn't get hammered
    // 100 times/min; the user can still hit the manual Save button to
    // retry immediately, and a new keystroke also restarts the timer.
    useEffect(() => {
        if (embedded || !dirty || saving) return;
        const delay = saveError ? 5000 : 600;
        const t = setTimeout(() => { void onSave(); }, delay);
        return () => clearTimeout(t);
    }, [draft, dirty, saving, saveError, embedded, onSave]);

    // Flush on unmount — covers step change (parent re-keys us), panel
    // close, page navigation. Without this, clicking another node within
    // 600ms of typing would silently discard the edit.
    useEffect(() => () => { void onSave(); }, [onSave]);

    return { draft, setDraft, set, setNested, dirty, reset, onSave };
}
