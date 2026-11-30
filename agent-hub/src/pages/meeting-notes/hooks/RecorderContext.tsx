import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import useAudioRecorder from './useAudioRecorder';
import * as api from '@/api/transcriptionsApi';
import { generateAutoTitle } from '../lib/format';
import useTranslation from '@/hooks/useTranslation';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { errorCode } from '@/utils/caughtError';
import { useImportJobFollower } from './useImportJobFollower';

/** Why an upload was moved to another engine (server/routes/transcriptions/upload.js). */
export interface ProviderFallback {
    from?: string;
    to?: string;
    reason?: string;
    message?: string;
}

export interface UploadResultBody {
    id?: string;
    jobId?: string;
    providerFallback?: ProviderFallback | null;
}

/** What an upload or import answered: `ok`, or why not. */
export interface UploadOutcome {
    ok: boolean;
    result?: UploadResultBody;
    error?: unknown;
    pending?: boolean;
}

export interface CaptureSettings {
    language: string;
    provider: string;
    contextTerms: string;
    attendees: string;
    numSpeakers: string;
}

interface ImportOptions {
    language?: string;
    contextTerms?: string;
}

/** The MediaRecorder wrapper's surface (hooks/useAudioRecorder). */
export interface RecorderHandle {
    state: string;
    elapsed: number;
    level: number;
    error: Error | null;
    start: () => void | Promise<void>;
    stop: () => void;
    pause: () => void;
    resume: () => void;
    cancel: () => void;
}

export interface RecorderValue {
    recorder: RecorderHandle;
    settings: CaptureSettings;
    setSettings: Dispatch<SetStateAction<CaptureSettings>>;
    uploading: boolean;
    uploadStage: string;
    uploadError: unknown;
    lastResultId: string | null;
    lastResultMeta: { providerFallback: ProviderFallback | null } | null;
    consumeLastResult: () => { id: string | null; meta: { providerFallback: ProviderFallback | null } | null };
    uploadFile: (file: File) => Promise<UploadOutcome>;
    uploadFromNextcloud: (item: { path: string; name?: string }) => Promise<UploadOutcome>;
    importFromGoogleMeet: (item: { eventId: string; meetingCode?: string; title?: string }, opts?: ImportOptions) => Promise<UploadOutcome>;
    importFromTeams: (item: { eventId: string }, opts?: ImportOptions) => Promise<UploadOutcome>;
    retryWithProvider: (provider?: string) => Promise<UploadOutcome>;
    canRetry: boolean;
    version: number;
    clearError: () => void;
}

const RecorderContext = createContext<RecorderValue | null>(null);

/** A fresh upload attempt id, or undefined where the browser has no randomUUID (an insecure origin). */
function newClientUploadId(): string | undefined {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : undefined;
}

const STAGES = [
    'Uploading audio…',
    'Converting audio format…',
    'Transcribing speech…',
    'Identifying speakers…',
    'Generating summary…',
    'Finalizing…',
];

/**
 * Capture settings shared by every entry point (record, upload, Talk, Meet).
 * Declared once so the provider and the out-of-provider fallback cannot drift
 * apart — they already had, which is how `attendees` and `numSpeakers` went
 * missing from the fallback and from every consumer's inferred type.
 */

const DEFAULT_SETTINGS: CaptureSettings = { language: 'nl', provider: '', contextTerms: '', attendees: '', numSpeakers: '' };

/**
 * The capture settings plus whether the user picked the language.
 *
 * `languageChosen`: the user picked a language in the capture controls. Until then the
 * language is only the default ('nl'), which a recording or an upload needs, but which must
 * not override the language configured in the Teams / Meet notes settings on a manual import.
 * `chosenLanguage` is the fallback language of such an import: the capture language when the
 * user chose one, else none, so the server uses the provider's configured notes language.
 */
function useCaptureSettings() {
    const [capture, setCapture] = useState({ settings: DEFAULT_SETTINGS, languageChosen: false });
    const setSettings = useCallback<Dispatch<SetStateAction<CaptureSettings>>>((next) => {
        setCapture((prev) => {
            const nextSettings = typeof next === 'function' ? next(prev.settings) : next;
            return { settings: nextSettings, languageChosen: prev.languageChosen || nextSettings.language !== prev.settings.language };
        });
    }, []);
    return { settings: capture.settings, setSettings, chosenLanguage: capture.languageChosen ? capture.settings.language : undefined };
}

/**
 * Shell-level provider. One MediaRecorder for the whole app — survives modal
 * close and page navigation. Pages call `useRecorder()` to read state and
 * trigger start/stop.
 */
export function RecorderProvider({ children }: { children?: ReactNode }) {
    const { settings, setSettings, chosenLanguage } = useCaptureSettings();
    const { t, resolvedLocale } = useTranslation();
    const [uploading, setUploading] = useState(false);
    const [uploadStage, setUploadStage] = useState('');
    const [uploadError, setUploadError] = useState<unknown>(null);
    const [lastResultId, setLastResultId] = useState<string | null>(null);
    const [lastResultMeta, setLastResultMeta] = useState<{ providerFallback: ProviderFallback | null } | null>(null);
    const [lastFailedFile, setLastFailedFile] = useState<File | null>(null);
    // Retained alongside the file: a failed RECORDING retried through
    // "switch engine & retry" must not be re-filed as an upload.
    const [lastFailedCapture, setLastFailedCapture] = useState<string>('upload');
    const [version, setVersion] = useState(0); // bumps when a transcription finishes — list listeners refetch
    // A manual Teams / Meet import runs on the server after a 202; the job is
    // polled until it ends, and the promise the panel awaits settles then.
    const followImportJob = useImportJobFollower({
        onUploading: (stage) => { setUploading(stage !== null); setUploadStage(stage ?? ''); },
        onDone: (noteId) => { setLastResultId(noteId); setLastResultMeta({ providerFallback: null }); setVersion((v) => v + 1); },
        onFailed: setUploadError,
    });

    const handleFileReady = useCallback(async (file: File, overrideProvider?: string, captureMode = 'upload'): Promise<UploadOutcome> => {
        setUploading(true);
        setUploadError(null);
        let stageIdx = 0;
        setUploadStage(STAGES[0]);
        const stageTimer = setInterval(() => {
            stageIdx = Math.min(stageIdx + 1, STAGES.length - 1);
            setUploadStage(STAGES[stageIdx]);
        }, 15000);
        try {
            const isRecording = captureMode === 'recording';
            const title = isRecording ? generateAutoTitle(t, resolvedLocale) : file.name.replace(/\.[^/.]+$/, '');
            const controller = new AbortController();
            const tid = setTimeout(() => controller.abort(), 600000);
            const provider = overrideProvider || settings.provider || undefined;
            const result = await api.uploadAudio({
                file,
                language: settings.language,
                title,
                contextTerms: settings.contextTerms,
                attendees: settings.attendees,
                numSpeakers: settings.numSpeakers,
                provider,
                // Recorded in the browser vs a file the user picked. The backend
                // stored both as 'upload', so when the audio was later missing it
                // could only say "please upload again" — advice a user with a
                // browser recording cannot possibly follow, because those bytes
                // never existed anywhere else.
                captureMode,
                // One id per attempt: a repeat of this same POST dedups on the
                // server. A retry with another engine is a new attempt, a new id.
                clientUploadId: newClientUploadId(),
                signal: controller.signal,
            });
            clearTimeout(tid);
            setLastResultId(result.id);
            setLastResultMeta({ providerFallback: result.providerFallback || null });
            setLastFailedFile(null);
            setVersion((v) => v + 1);
            return { ok: true, result };
        } catch (err) {
            setLastFailedFile(file);
            setLastFailedCapture(captureMode);
            setUploadError(err);
            return { ok: false, error: err };
        } finally {
            clearInterval(stageTimer);
            setUploading(false);
            setUploadStage('');
        }
    }, [settings.language, settings.provider, settings.contextTerms, settings.attendees, settings.numSpeakers, t, resolvedLocale]);

    const recorder = useAudioRecorder({ onStopped: (file: File) => handleFileReady(file, undefined, 'recording') });

    const uploadFile = useCallback(async (file: File): Promise<UploadOutcome> => {
        return handleFileReady(file, undefined, 'upload');
    }, [handleFileReady]);

    const retryWithProvider = useCallback(async (provider?: string): Promise<UploadOutcome> => {
        if (!lastFailedFile) return { ok: false };
        return handleFileReady(lastFailedFile, provider, lastFailedCapture);
    }, [lastFailedFile, lastFailedCapture, handleFileReady]);

    const uploadFromNextcloud = useCallback(async (item: { path: string; name?: string }): Promise<UploadOutcome> => {
        setUploading(true);
        setUploadError(null);
        setUploadStage(STAGES[0]);
        try {
            const result = await api.uploadFromNextcloud({
                path: item.path,
                language: settings.language,
                provider: settings.provider || undefined,
                title: (item.name || 'meeting').replace(/\.[^/.]+$/, ''),
                contextTerms: settings.contextTerms,
            });
            setLastResultId(result.id);
            setLastResultMeta({ providerFallback: result.providerFallback || null });
            setVersion((v) => v + 1);
            return { ok: true, result };
        } catch (err) {
            setUploadError(err);
            return { ok: false, error: err };
        } finally {
            setUploading(false);
            setUploadStage('');
        }
    }, [settings.language, settings.provider, settings.contextTerms]);

    const importFromGoogleMeet = useCallback(async (item: { eventId: string; meetingCode?: string; title?: string }, { language, contextTerms }: ImportOptions = {}): Promise<UploadOutcome> => {
        setUploading(true);
        setUploadError(null);
        setUploadStage(STAGES[0]);
        try {
            const result = await api.importGoogleMeetRecording({
                eventId: item.eventId,
                meetingCode: item.meetingCode,
                language: language || chosenLanguage,
                title: item.title || undefined,
                contextTerms: contextTerms ?? settings.contextTerms,
            });
            // 202: the import runs on the server; follow its job.
            if (result && result.jobId && !result.id) return await followImportJob('gmeet', result.jobId);
            setLastResultId(result.id);
            setLastResultMeta({ providerFallback: result.providerFallback || null });
            setVersion((v) => v + 1);
            return { ok: true, result };
        } catch (err) {
            setUploadError(err);
            return { ok: false, error: err };
        } finally {
            setUploading(false);
            setUploadStage('');
        }
    }, [chosenLanguage, settings.contextTerms, followImportJob]);

    const importFromTeams = useCallback(async (item: { eventId: string }, { language, contextTerms }: ImportOptions = {}): Promise<UploadOutcome> => {
        setUploading(true);
        setUploadError(null);
        setUploadStage(STAGES[0]);
        try {
            const result = await api.importTeamsMeeting({
                eventId: item.eventId,
                language: language || chosenLanguage,
                contextTerms: contextTerms ?? settings.contextTerms,
            });
            // 202: the import runs on the server (a long recording takes far
            // longer than a request may); follow its job until it ends.
            if (result && result.jobId && !result.id) return await followImportJob('teams', result.jobId);
            setLastResultId(result.id);
            setLastResultMeta({ providerFallback: result.providerFallback || null });
            setVersion((v) => v + 1);
            return { ok: true, result };
        } catch (err) {
            setUploadError(err);
            return { ok: false, error: err };
        } finally {
            setUploading(false);
            setUploadStage('');
        }
    }, [chosenLanguage, settings.contextTerms, followImportJob]);

    const consumeLastResult = useCallback(() => {
        const id = lastResultId;
        const meta = lastResultMeta;
        setLastResultId(null);
        setLastResultMeta(null);
        return { id, meta };
    }, [lastResultId, lastResultMeta]);

    const value = useMemo(() => ({
        recorder,
        settings,
        setSettings,
        uploading,
        uploadStage,
        uploadError,
        lastResultId,
        lastResultMeta,
        consumeLastResult,
        uploadFile,
        uploadFromNextcloud,
        importFromGoogleMeet,
        importFromTeams,
        retryWithProvider,
        // Nothing to retry when the bytes never reached the API: the same file
        // over the same proxy limit fails identically, and switching engine
        // cannot help a request that was refused before routing. The error text
        // carries the actual way forward.
        canRetry: !!lastFailedFile && errorCode(uploadError) !== 'payload_too_large',
        version,
        clearError: () => { setUploadError(null); setLastFailedFile(null); },
    }), [recorder, settings, setSettings, uploading, uploadStage, uploadError, lastResultId, lastResultMeta, consumeLastResult, uploadFile, uploadFromNextcloud, importFromGoogleMeet, importFromTeams, retryWithProvider, lastFailedFile, version]);

    return <RecorderContext.Provider value={value}>{children}</RecorderContext.Provider>;
}

export function useRecorder(): RecorderValue {
    const ctx = useContext(RecorderContext);
    if (!ctx) {
        // Safe no-op fallback so components used outside the provider
        // (e.g. Storybook) don't crash.
        //
        // Shares DEFAULT_SETTINGS with the provider so the two shapes cannot
        // drift again — they had, which is how `attendees` and `numSpeakers`
        // went missing here and from every consumer's inferred type.
        return {
            recorder: { state: 'idle', elapsed: 0, level: 0, error: null, start: () => {}, stop: () => {}, pause: () => {}, resume: () => {}, cancel: () => {} },
            settings: DEFAULT_SETTINGS,
            setSettings: /** @type {React.Dispatch<React.SetStateAction<CaptureSettings>>} */ (() => {}),
            uploading: false,
            uploadStage: '',
            uploadError: /** @type {(Error & { code?: string }) | null} */ (null),
            lastResultId: null,
            lastResultMeta: null,
            consumeLastResult: () => ({ id: null, meta: null }),
            uploadFile: async () => ({ ok: false }),
            uploadFromNextcloud: async () => ({ ok: false }),
            importFromGoogleMeet: async () => ({ ok: false }),
            importFromTeams: /** @type {(item: { eventId: string }, opts?: { language?: string, contextTerms?: string }) => Promise<{ ok: boolean, pending?: boolean }>} */ (async () => ({ ok: false })),
            retryWithProvider: async () => ({ ok: false }),
            canRetry: false,
            version: 0,
            clearError: () => {},
        };
    }
    return ctx;
}
