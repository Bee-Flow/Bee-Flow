// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { failureKind, failureShort, failureText } from './failureText';

const t = (_k: string | undefined, fallback?: unknown) => String(fallback);

describe('failure text', () => {
    it('reads the kind from the engine\'s own sentence, without naming the engine', () => {
        expect(failureKind('Transcription failed: pyannote returned no speech. Check the audio and try again.')).toBe('no_speech');
        expect(failureKind('WhisperX returned no speech segments.')).toBe('no_speech');
        expect(failureKind('Transcription failed: processing stopped without finishing (the server may have restarted during the run).')).toBe('interrupted');
        expect(failureKind('Scaleway answered 503')).toBe('service');
        expect(failureKind('')).toBe('unknown');
        const text = failureText(t, 'pyannote returned no speech. Check the audio and try again.');
        expect(text).toMatch(/No speech was found/);
        expect(text).not.toMatch(/pyannote/i);
    });

    it('gives a library row a short plain phrase', () => {
        expect(failureShort(t, 'pyannote returned no speech')).toBe('no speech found');
        expect(failureShort(t, 'anything else')).toBe('transcription failed');
    });
});
