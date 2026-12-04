/**
 * The voice profile calls (server/routes/voiceprints.js).
 *
 * Enrolment is multipart: the clip under `audio`, plus `consent` (the literal
 * string 'true'), `language` and `duration_seconds`. It is never retried:
 * every attempt is a paid job on the transcription provider.
 */

import { api } from '@/core/api/client';
import { uploadFile } from '@/core/api/xhrUpload';

import { readAvailability } from './readers';
import type { VoiceprintAvailability } from '../model/types';

/** The server's multer cap (15 MB). */
const MAX_ENROLL_BYTES = 15 * 1024 * 1024;

export async function getAvailability(signal?: AbortSignal): Promise<VoiceprintAvailability> {
    return readAvailability(await api.get<unknown>('/api/voiceprints/availability', { signal }));
}

export async function deleteVoiceprint(): Promise<void> {
    await api.delete('/api/voiceprints/me');
}

export interface EnrolInput {
    uri: string;
    fileName: string;
    mimeType: string;
    seconds: number;
    language: string;
}

export async function enrolVoiceprint(input: EnrolInput, signal?: AbortSignal): Promise<void> {
    await uploadFile(
        {
            path: '/api/voiceprints/me',
            field: 'audio',
            maxBytes: MAX_ENROLL_BYTES,
            extra: {
                consent: 'true',
                language: input.language,
                duration_seconds: String(Math.round(input.seconds)),
            },
        },
        { uri: input.uri, name: input.fileName, mimeType: input.mimeType, size: 0 },
        { signal },
    );
}
