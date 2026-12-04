/**
 * The enrolment flow: consent, record, upload.
 *
 * A clip shorter than the minimum is dropped rather than uploaded (a wasted
 * provider job), and the error comes back as the server's own code so the
 * sheet can show the same sentences as the web.
 */

import { useCallback, useState } from 'react';

import { ApiError } from '@/core/api/client';
import { errorCode } from '@/core/api/errors';
import { currentLocale, translate } from '@/core/i18n';

import { useEnrolVoiceprint } from './mutations';
import { useClipRecorder, type Clip, type ClipRecorder } from './useClipRecorder';
import { errorKey } from '../model/state';
import type { VoiceprintLimits } from '../model/types';

export interface EnrolFlow {
    recorder: ClipRecorder;
    consent: boolean;
    setConsent: (value: boolean) => void;
    uploading: boolean;
    error: string | null;
    canStop: boolean;
    toggle: () => Promise<void>;
    reset: () => void;
}

const FAILED = 'Recording your voice profile failed. Please try again.';

export function useEnrolFlow(limits: VoiceprintLimits, onEnrolled: () => void): EnrolFlow {
    const enrol = useEnrolVoiceprint();
    const [consent, setConsent] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const submit = useCallback(
        async (clip: Clip | null) => {
            if (!clip || clip.seconds < limits.minSeconds) return;
            setError(null);
            try {
                await enrol.mutateAsync({
                    uri: clip.uri,
                    fileName: 'voice-profile.m4a',
                    mimeType: 'audio/mp4',
                    seconds: clip.seconds,
                    language: currentLocale() || 'nl',
                });
                onEnrolled();
            } catch (err) {
                const code = err instanceof ApiError ? errorCode(err) : '';
                setError(translate(errorKey(code), FAILED));
            }
        },
        [enrol, limits.minSeconds, onEnrolled],
    );

    const recorder = useClipRecorder(limits.maxSeconds, (clip) => void submit(clip));
    const recording = recorder.phase === 'recording';

    const toggle = async () => {
        if (recording) {
            await submit(await recorder.stop());
            return;
        }
        setError(null);
        const permission = recorder.permission.granted ? recorder.permission : await recorder.requestPermission();
        if (permission.granted) await recorder.start();
    };

    return {
        recorder,
        consent,
        setConsent,
        uploading: enrol.isPending,
        error,
        canStop: recorder.elapsed >= limits.minSeconds,
        toggle,
        reset: () => {
            setError(null);
            setConsent(false);
            enrol.reset();
        },
    };
}
