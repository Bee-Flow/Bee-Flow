/**
 * The composer's reach from its page (ComposerHandle): a starter chip opens
 * the file picker, the meeting picker or the template picker, or starts a
 * request in the box; "Add again" in the conversation opens the file picker.
 * Also what the "+" menu's own rows need for the same things.
 */
import { useImperativeHandle, useState, type Ref, type RefObject } from 'react';
import type { ComposerHandle } from './index.types';

interface UseComposerHandleInput {
    handleRef?: Ref<ComposerHandle>;
    textareaRef: RefObject<HTMLTextAreaElement | null>;
    setInput: (value: string) => void;
    openFilePicker: () => void;
    incognito: boolean;
    fill: { canFillTemplate: boolean; setTemplatesOpen: (open: boolean) => void };
    /** Switch Image on (the box stays empty, ready for the description). */
    startImage: () => void;
}

export default function useComposerHandle({ handleRef, textareaRef, setInput, openFilePicker, incognito, fill, startImage }: UseComposerHandleInput) {
    const [meetingPickerOpen, setMeetingPickerOpen] = useState(false);
    // Every new value opens the "+" menu once (ComposerToolsMenu `openRequest`).
    const [plusOpenRequest, setPlusOpenRequest] = useState(0);
    // The start of a request in the box, the cursor after it: Bee asks nothing first.
    const seed = (text: string) => {
        setInput(text);
        requestAnimationFrame(() => {
            const el = textareaRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
        });
    };
    const openMeetingPicker = () => { if (!incognito) setMeetingPickerOpen(true); };
    useImperativeHandle(handleRef, () => ({
        openFilePicker,
        openTemplates: () => {
            if (!fill.canFillTemplate) return;
            fill.setTemplatesOpen(true);
            setPlusOpenRequest(n => n + 1);
        },
        // The meeting picker opens beside the "+" menu, so the menu opens with it.
        openMeetingPicker: () => {
            if (incognito) return;
            setMeetingPickerOpen(true);
            setPlusOpenRequest(n => n + 1);
        },
        seed,
        startImage: () => { startImage(); requestAnimationFrame(() => textareaRef.current?.focus()); },
        canFillTemplate: fill.canFillTemplate,
    }));
    return { seed, meetingPickerOpen, openMeetingPicker, closeMeetingPicker: () => setMeetingPickerOpen(false), plusOpenRequest, openPlus: () => setPlusOpenRequest(n => n + 1) };
}
