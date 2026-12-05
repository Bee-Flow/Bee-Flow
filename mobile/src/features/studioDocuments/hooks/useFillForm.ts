/**
 * The state of one fill-in form (the web's useTemplateFillForm): what the
 * person typed, saved a moment after they stop (PUT /values, every field
 * changed since the last save in one request, one save at a time), the
 * reason next to a field the server refused, where the filling stands, the
 * assistant's final check, and "Check and finish".
 *
 * A new read of the document (the assistant stored values in this turn) is
 * merged in: every field takes the stored value except the ones this person
 * is changing right now. What is unsaved when the form goes away is sent then.
 */

import { useEffect, useRef, useState, type MutableRefObject } from 'react';

import { describeError } from '@/core/api/errors';

import { NO_TEAM, type FillDocument, type FillProgress, type FillTeam } from '../api/fillReaders';
import { reviewFill, saveFillValues, type SaveOptions } from '../api/templateFill';
import { localProgress, phaseOf, wireValue } from '../model/fill';

const SAVE_DELAY_MS = 600;

export type FillSaveStatus = 'idle' | 'saving' | 'saved' | 'error';
type Values = Record<string, unknown>;

interface Standing {
    missingRequired: { key: string; label: string }[];
    issues: string[];
    filled: number;
    total: number;
    complete: boolean;
    finished: boolean;
}

const standingOf = (out: FillProgress): Standing => ({
    missingRequired: out.missingRequired,
    issues: out.issues,
    filled: out.filled,
    total: out.total,
    complete: out.complete,
    finished: out.finished,
});

interface Core {
    doc: FillDocument;
    latestRef: MutableRefObject<Values>;
    dirtyRef: MutableRefObject<Set<string>>;
    savingRef: MutableRefObject<Set<string>>;
    aliveRef: MutableRefObject<boolean>;
    standingRef: MutableRefObject<Standing>;
    teamRef: MutableRefObject<FillTeam>;
    setValues: (v: Values) => void;
    setStanding: (s: Standing) => void;
    setTeam: (t: FillTeam) => void;
    /** A value put in from outside the field (a suggestion, a new read): its input starts again from it. */
    bump: (keys: string[]) => void;
    onSynced?: () => void;
}

function useCore(doc: FillDocument, onSynced?: () => void) {
    const [values, setValuesState] = useState<Values>(() => ({ ...doc.values }));
    const [standing, setStandingState] = useState<Standing>(() => ({ ...localProgress(doc.fields, doc.values), issues: [], finished: doc.finished }));
    const [team, setTeamState] = useState<FillTeam>(() => doc.team ?? NO_TEAM);
    const [epochs, setEpochs] = useState<Record<string, number>>({});
    const refs = { latestRef: useRef(values), standingRef: useRef(standing), teamRef: useRef(team) };
    const core: Core = {
        doc,
        ...refs,
        dirtyRef: useRef(new Set<string>()),
        savingRef: useRef(new Set<string>()),
        aliveRef: useRef(true),
        onSynced,
        setValues: (v) => {
            refs.latestRef.current = v;
            setValuesState(v);
        },
        setStanding: (s) => {
            refs.standingRef.current = s;
            setStandingState(s);
        },
        setTeam: (t) => {
            refs.teamRef.current = t;
            setTeamState(t);
        },
        bump: (keys) => setEpochs((e) => ({ ...e, ...Object.fromEntries(keys.map((k) => [k, (e[k] ?? 0) + 1])) })),
    };
    return { core, values, standing, team, epochs };
}

const wireValues = (values: Values, keys: string[]): Values => Object.fromEntries(keys.map((k) => [k, wireValue(values[k])]));

function take(core: Core, out: FillProgress) {
    core.setStanding(standingOf(out));
    core.setTeam(out.team);
    core.onSynced?.();
}

function useSaver(core: Core) {
    const [issues, setIssues] = useState<Record<string, string>>({});
    const [status, setStatus] = useState<FillSaveStatus>('idle');
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const queue = useRef<Promise<unknown>>(Promise.resolve());
    const { doc, dirtyRef, savingRef, latestRef, aliveRef } = core;

    useEffect(() => {
        aliveRef.current = true;
        // What is unsaved at leaving time is what to send: the ref objects themselves are stable.
        const values = latestRef;
        const unsaved = dirtyRef;
        return () => {
            aliveRef.current = false;
            if (timer.current) clearTimeout(timer.current);
            const keys = [...unsaved.current];
            if (keys.length) saveFillValues(doc.id, wireValues(values.current, keys)).catch(() => undefined);
        };
    }, [doc.id, aliveRef, dirtyRef, latestRef]);

    const send = async (options: SaveOptions): Promise<FillProgress | null> => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        const keys = [...dirtyRef.current];
        dirtyRef.current.clear();
        if (keys.length === 0 && !options.finish && !options.dismiss?.length) return null;
        setStatus('saving');
        for (const k of keys) savingRef.current.add(k);
        try {
            const out = await saveFillValues(doc.id, wireValues(latestRef.current, keys), options);
            if (!aliveRef.current) return out;
            setIssues((prev) => {
                const next = { ...prev };
                for (const k of keys) delete next[k];
                for (const r of out.rejected) next[r.key] = r.message;
                return next;
            });
            take(core, out);
            setStatus('saved');
            return out;
        } catch {
            for (const k of keys) dirtyRef.current.add(k);
            if (aliveRef.current) setStatus('error');
            return null;
        } finally {
            for (const k of keys) savingRef.current.delete(k);
        }
    };

    /** Queued behind the save on its way, so two saves never cross. */
    const save = (options: SaveOptions = {}): Promise<FillProgress | null> => {
        const next = queue.current.then(() => send(options));
        queue.current = next;
        return next;
    };

    const onChange = (key: string, value: unknown) => {
        core.setValues({ ...latestRef.current, [key]: value });
        dirtyRef.current.add(key);
        setStatus('idle');
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
    };
    return { issues, status, save, onChange };
}

/** A new read of the same document: taken over for every field this person is not changing now. */
function useFreshRead(core: Core) {
    const first = useRef(core.doc);
    // The core is rebuilt every render; only a new read of the document matters here.
    const coreRef = useRef(core);
    useEffect(() => {
        coreRef.current = core;
    });
    const { doc } = core;
    useEffect(() => {
        if (first.current === doc) return;
        first.current = doc;
        const core = coreRef.current;
        const mine = new Set([...core.dirtyRef.current, ...core.savingRef.current]);
        const merged = { ...core.latestRef.current };
        const changed: string[] = [];
        for (const key of new Set([...Object.keys(merged), ...Object.keys(doc.values)])) {
            if (mine.has(key) || JSON.stringify(merged[key]) === JSON.stringify(doc.values[key])) continue;
            if (doc.values[key] === undefined) delete merged[key];
            else merged[key] = doc.values[key];
            changed.push(key);
        }
        core.setValues(merged);
        if (changed.length) core.bump(changed);
        core.setStanding({ ...core.standingRef.current, ...localProgress(doc.fields, merged), finished: doc.finished });
        core.setTeam(doc.team);
    }, [doc]);
}

const withoutRemark = (team: FillTeam, key: string): FillTeam =>
    team.review ? { ...team, review: { ...team.review, findings: team.review.findings.filter((f) => f.key !== key) } } : team;

function useFinalCheck(core: Core, saver: ReturnType<typeof useSaver>) {
    const [check, setCheck] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
    const runCheck = async (): Promise<FillProgress | null> => {
        await saver.save();
        setCheck({ busy: true, error: null });
        try {
            const out = await reviewFill(core.doc.id);
            if (core.aliveRef.current) {
                take(core, out);
                setCheck({ busy: false, error: null });
            }
            return out;
        } catch (err) {
            if (core.aliveRef.current) setCheck({ busy: false, error: describeError(err).message });
            return null;
        }
    };
    const acceptRemark = (key: string) => {
        const remark = core.teamRef.current.review?.findings.find((f) => f.key === key);
        if (!remark || remark.suggestion === undefined) return;
        saver.onChange(key, remark.suggestion);
        core.bump([key]);
        core.setTeam(withoutRemark(core.teamRef.current, key));
        void saver.save();
    };
    const dismissRemark = (key: string) => {
        core.setTeam(withoutRemark(core.teamRef.current, key));
        void saver.save({ dismiss: [key] });
    };
    return { check, runCheck, acceptRemark, dismissRemark };
}

export function useFillForm(doc: FillDocument, onSynced?: () => void) {
    const { core, values, standing, team, epochs } = useCore(doc, onSynced);
    const saver = useSaver(core);
    useFreshRead(core);
    const final = useFinalCheck(core, saver);
    const [refusedFor, setRefusedFor] = useState<string[] | null>(null);
    const phase = phaseOf(standing, team, final.check.error !== null);

    /** The one button: what is missing, else the final check once, else finished. */
    const onDone = async () => {
        const saved = await saver.save();
        const now = saved ? standingOf(saved) : core.standingRef.current;
        if (!now.complete) return setRefusedFor(now.missingRequired.map((m) => m.label));
        setRefusedFor(null);
        if (phaseOf(now, core.teamRef.current, final.check.error !== null) === 'check') {
            const checked = await final.runCheck();
            if (!checked || checked.team.review?.findings.length) return;
        }
        const out = await saver.save({ finish: true });
        if (out && !out.finished) setRefusedFor(out.missingRequired.map((m) => m.label));
    };

    return {
        values,
        issues: saver.issues,
        standing,
        status: saver.status,
        team,
        phase,
        check: final.check,
        refusedFor,
        onChange: saver.onChange,
        /** Put a value in from outside its field (a suggestion, a proposal). */
        setFrom: (key: string, value: unknown) => {
            saver.onChange(key, value);
            core.bump([key]);
        },
        epochs,
        onDone,
        runCheck: final.runCheck,
        acceptRemark: final.acceptRemark,
        dismissRemark: final.dismissRemark,
        setTeam: core.setTeam,
        flush: () => saver.save(),
    };
}

export type FillForm = ReturnType<typeof useFillForm>;
