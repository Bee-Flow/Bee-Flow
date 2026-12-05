/**
 * What the composer holds before a send: the words, whether the Image switch
 * is on, the files that go with them, and the send itself.
 */

import * as Haptics from 'expo-haptics';
import { useState } from 'react';

import type { ComposerExtras } from '../model/composerExtras';
import type { Attachment } from '../model/types';

const NO_FILES: Attachment[] = [];

export interface ComposerDraftInput {
    initialText?: string;
    extras: ComposerExtras;
    picker: { attachments: Attachment[]; clear: () => void };
    disabled: boolean;
    streaming: boolean;
    onSend: (text: string, attachments: Attachment[], options?: { createImage?: boolean }) => void;
    onStop: () => void;
}

export function useComposerDraft({ initialText, extras, picker, disabled, streaming, onSend, onStop }: ComposerDraftInput) {
    const [text, setText] = useState(initialText ?? '');
    const [imageOn, setImageOn] = useState(false);
    // Images are for a signed-in, stored chat: an incognito one never asks for one.
    const imageMode = imageOn && Boolean(extras.mediaGates?.image) && !extras.incognito;
    // An incognito chat takes no files: they would have to be stored to be read.
    const files = extras.incognito ? NO_FILES : picker.attachments;
    const canSend = (text.trim().length > 0 || files.length > 0) && !disabled;

    const submit = () => {
        if (streaming) {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            onStop();
            return;
        }
        if (!canSend) return;
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onSend(text.trim(), files, imageMode ? { createImage: true } : undefined);
        setText('');
        picker.clear();
    };

    return { text, setText, setImageOn, imageMode, files, canSend, submit };
}
