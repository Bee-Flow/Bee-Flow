// The conversation with the spreadsheet assistant: what was asked, what came
// back, and what it did to the cells. Kept in memory only.
//
// Order of a question: the queued edits are sent first (so the server reads
// the latest cells), then the question. The answer's changes are ALREADY saved
// on the server, so they are laid over the local cells without a save; Undo
// writes the old values back through the normal edit path, to the tab the
// assistant changed (also when another tab is on screen by then).

import { useCallback, useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { askSheetAssistant, type AssistantChange, type AssistantTurn } from './sheetAssistantApi';
import type { SelectionKind } from './sheetModel';
import type { SheetChartsState } from './useSheetCharts';
import type { SheetState } from './useSheet';
import { sheetErrorText } from './sheetErrorText';

const FLASH_MS = 3000;
const HISTORY_TURNS = 6;

/** A selection with no kind given: one cell, or a block. */
function kindFromSelection(selection: string | null): SelectionKind | undefined {
    if (!selection) return undefined;
    return selection.includes(':') ? 'range' : 'cell';
}

interface SheetQuestion { text: string; selection: string | null; modelTier: string; selectionKind?: SelectionKind }

export interface AssistantMessage {
    id: number;
    role: 'user' | 'assistant';
    content: string;
    error?: boolean;
    changes?: Record<string, AssistantChange>;
    /** On a failed answer: the question, to ask it again. */
    asked?: SheetQuestion;
    /** The tab the changes were made on. */
    tab?: string;
    undone?: boolean;
    /** The tier asked for and the one the server says answered. */
    requestedTier?: string;
    tier?: string | null;
}

export interface SheetAssistant {
    messages: AssistantMessage[];
    busy: boolean;
    flashed: Set<string>;
    /** Ask. Resolves with the assistant's message (an error one when it failed), or null when nothing was sent. */
    send: (text: string, selection: string | null, modelTier: string, selectionKind?: SelectionKind) => Promise<AssistantMessage | null>;
    /** Ask the question of a failed answer again, in its place. */
    retry: (id: number) => void;
    stop: () => void;
    undo: (id: number) => void;
}

export default function useSheetAssistant(docId: string, sheet: SheetState, charts?: SheetChartsState): SheetAssistant {
    const { t } = useTranslation();
    const applyCharts = charts?.applyCharts;
    const [messages, setMessages] = useState<AssistantMessage[]>([]);
    const [busy, setBusy] = useState(false);
    const [flashed, setFlashed] = useState<Set<string>>(new Set());
    const log = useRef<AssistantMessage[]>([]);
    const nextId = useRef(1);
    const abort = useRef<AbortController | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const sheetRef = useRef(sheet);
    useEffect(() => { sheetRef.current = sheet; });

    const push = useCallback((m: Omit<AssistantMessage, 'id'>) => {
        const msg = { ...m, id: nextId.current++ };
        log.current = [...log.current, msg];
        setMessages(log.current);
        return msg;
    }, []);

    const flash = useCallback((names: string[]) => {
        if (flashTimer.current) clearTimeout(flashTimer.current);
        setFlashed(new Set(names));
        flashTimer.current = setTimeout(() => { flashTimer.current = null; setFlashed(new Set()); }, FLASH_MS);
    }, []);

    useEffect(() => () => {
        if (flashTimer.current) clearTimeout(flashTimer.current);
        abort.current?.abort();
    }, []);

    const send = useCallback(async (text: string, selection: string | null, modelTier: string, selectionKind?: SelectionKind): Promise<AssistantMessage | null> => {
        const message = text.trim();
        if (!message || abort.current) return null;
        const history: AssistantTurn[] = log.current.filter((m) => !m.error).slice(-HISTORY_TURNS).map((m) => ({ role: m.role, content: m.content }));
        push({ role: 'user', content: message });
        const ctrl = new AbortController();
        abort.current = ctrl;
        setBusy(true);
        let reply: AssistantMessage;
        try {
            await sheetRef.current.flush().catch(() => undefined);
            const tab = sheetRef.current.activeTab;
            const answer = await askSheetAssistant(docId, {
                message, selection, selectionKind: selectionKind ?? kindFromSelection(selection), history, modelTier,
                ...(tab ? { tab } : {}),
            }, ctrl.signal);
            const names = Object.keys(answer.changes).filter((k) => answer.changes[k].before !== answer.changes[k].after);
            const changes = Object.fromEntries(names.map((k) => [k, answer.changes[k]]));
            if (names.length) {
                // Only onto the tab asked about: another tab may be on screen by now.
                sheetRef.current.applySaved(Object.fromEntries(names.map((k) => [k, changes[k].after])), tab);
                if (tab === sheetRef.current.activeTab) flash(names);
            }
            if (answer.charts?.length) applyCharts?.(answer.charts).catch(() => undefined);
            reply = push({ role: 'assistant', content: answer.reply, changes: names.length ? changes : undefined, tab, requestedTier: modelTier, tier: answer.tier });
        } catch (e) {
            if (ctrl.signal.aborted) {
                // The server may have finished and saved: show what it holds.
                reply = push({ role: 'assistant', error: true, content: t('spreadsheet.assistant.stopped', 'Stopped. The sheet was reloaded in case some changes were already saved.') });
                sheetRef.current.refresh().catch(() => undefined);
            } else {
                reply = push({ role: 'assistant', error: true, asked: { text: message, selection, modelTier, selectionKind }, content: sheetErrorText(e, t, t('spreadsheet.assistant.failed', 'Bee could not answer.')) });
            }
        } finally {
            abort.current = null;
            setBusy(false);
        }
        return reply;
    }, [docId, flash, push, t, applyCharts]);

    const retry = useCallback((id: number) => {
        const asked = log.current.find((m) => m.id === id)?.asked;
        if (!asked || abort.current) return;
        // The question and the refusal (its id follows the question's) make room for the next try.
        log.current = log.current.filter((m) => m.id !== id && m.id !== id - 1);
        void send(asked.text, asked.selection, asked.modelTier, asked.selectionKind);
    }, [send]);

    const stop = useCallback(() => { abort.current?.abort(); }, []);

    const undo = useCallback((id: number) => {
        const msg = log.current.find((m) => m.id === id);
        if (!msg?.changes || msg.undone) return;
        sheetRef.current.setCells(Object.fromEntries(Object.entries(msg.changes).map(([k, c]) => [k, c.before])), msg.tab);
        log.current = log.current.map((m) => (m.id === id ? { ...m, undone: true } : m));
        setMessages(log.current);
    }, []);

    return { messages, busy, flashed, send, retry, stop, undo };
}
