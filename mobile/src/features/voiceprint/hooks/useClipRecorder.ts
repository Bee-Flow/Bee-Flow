/**
 * A short, single-take recorder for the voice profile.
 *
 * Unlike the meeting recorder this keeps nothing: no journal, no library, no
 * background recording. The clip lives in the cache directory until it is
 * uploaded or discarded, and the recording hard-stops at `maxSeconds` (the
 * provider rejects anything over 30 s, and the clock drifts).
 */

import { RecordingPresets, setAudioModeAsync, useAudioRecorder, type RecordingOptions } from 'expo-audio';
import { useCallback, useEffect, useRef, useState } from 'react';

import { translate } from '@/core/i18n';
import { useMicPermission, type MicPermission } from '@/shared/device/useMicPermission';

export interface Clip {
    uri: string;
    seconds: number;
}

export type ClipPhase = 'idle' | 'recording' | 'stopping';

const OPTIONS: RecordingOptions = {
    ...RecordingPresets.HIGH_QUALITY,
    extension: '.m4a',
    sampleRate: 44100,
    numberOfChannels: 1,
    bitRate: 64000,
};

export interface ClipRecorder {
    phase: ClipPhase;
    elapsed: number;
    error: string | null;
    permission: MicPermission;
    requestPermission: () => Promise<MicPermission>;
    start: () => Promise<boolean>;
    /** Stops and hands back the clip, or null when nothing was recorded. */
    stop: () => Promise<Clip | null>;
    /** Stops and drops the clip. */
    cancel: () => Promise<void>;
}

export function useClipRecorder(maxSeconds: number, onAutoStop: (clip: Clip | null) => void): ClipRecorder {
    const [phase, setPhase] = useState<ClipPhase>('idle');
    const [elapsed, setElapsed] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const mic = useMicPermission(() => setError(translate('voiceprint.error_mic', 'Could not access the microphone.')));
    const audio = useAudioRecorder(OPTIONS);
    const phaseRef = useRef<ClipPhase>('idle');
    const autoStop = useRef(onAutoStop);
    useEffect(() => {
        autoStop.current = onAutoStop;
    });

    const set = (next: ClipPhase) => {
        phaseRef.current = next;
        setPhase(next);
    };

    const finish = useCallback(async (): Promise<Clip | null> => {
        if (phaseRef.current !== 'recording') return null;
        set('stopping');
        const seconds = audio.getStatus().durationMillis / 1000;
        try {
            await audio.stop();
        } catch {
            set('idle');
            setError(translate('voiceprint.error_mic', 'Could not access the microphone.'));
            return null;
        }
        set('idle');
        return audio.uri ? { uri: audio.uri, seconds } : null;
    }, [audio]);

    useEffect(() => {
        if (phase !== 'recording') return undefined;
        const id = setInterval(() => {
            const seconds = audio.getStatus().durationMillis / 1000;
            setElapsed(Math.floor(seconds));
            if (seconds >= maxSeconds) void finish().then((clip) => autoStop.current(clip));
        }, 250);
        return () => clearInterval(id);
    }, [phase, audio, maxSeconds, finish]);

    const start = async (): Promise<boolean> => {
        setError(null);
        const current = mic.permission.unknown ? await mic.refreshPermission() : mic.permission;
        if (!current.granted) return false;
        try {
            await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, interruptionMode: 'doNotMix' });
            await audio.prepareToRecordAsync(OPTIONS);
            audio.record();
            setElapsed(0);
            set('recording');
            return true;
        } catch {
            set('idle');
            setError(translate('voiceprint.error_mic', 'Could not access the microphone.'));
            return false;
        }
    };

    const cancel = async () => {
        if (phaseRef.current !== 'recording') return;
        set('stopping');
        try {
            await audio.stop();
        } catch {
            /* a recorder that already failed has nothing left to stop */
        }
        set('idle');
        setElapsed(0);
    };

    useEffect(() => () => void (phaseRef.current === 'recording' && audio.stop().catch(() => {})), [audio]);

    return { phase, elapsed, error, permission: mic.permission, requestPermission: mic.requestPermission, start, stop: finish, cancel };
}
