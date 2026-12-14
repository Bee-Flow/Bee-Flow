import { LoaderCircle, Mic, Square, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import useDictation from '@/components/chat/useDictation';

const button = 'inline-flex min-h-8 items-center gap-1.5 rounded-[var(--app-radius)] border border-[var(--border-default)] px-2 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]';

export function FieldDictation({ viewer, onText }: { viewer: unknown; onText: (text: string) => void }) {
    const id = viewer && typeof viewer === 'object' && 'id' in viewer ? viewer.id : null;
    if ((typeof id !== 'string' && typeof id !== 'number') || id === '') return null;
    return <Recorder key={id} onText={onText} />;
}

function Recorder({ onText }: { onText: (text: string) => void }) {
    const { t, locale } = useTranslation();
    const mic = useDictation({ language: locale, onText });
    if (!mic.supported) return null;
    const recording = mic.state === 'recording';
    const pending = mic.state === 'transcribing' || mic.requesting;
    return (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            {pending ? <span role="status" className="inline-flex items-center gap-1.5">
                <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />
                {mic.requesting ? t('studio_operations.permission', 'Waiting for microphone permission') : t('studio_operations.transcribing', 'Transcribing audio…')}
            </span> : <button type="button" className={button} aria-pressed={recording} onClick={mic.toggle}>
                {recording ? <><Square size={13} aria-hidden fill="currentColor" className="text-[var(--error-ink)]" />
                    {t('studio_operations.stop_recording', 'Stop and insert')} · {mic.seconds}s</> :
                    <><Mic size={14} aria-hidden />{t('studio_operations.dictate', 'Dictate')}</>}
            </button>}
            {(mic.requesting || recording) && <button className={button} type="button" onClick={mic.cancel}>
                <X size={14} aria-hidden />{t('studio_operations.discard', 'Discard recording')}
            </button>}
            {mic.error ? <span role="alert">{t('studio_operations.voice_failed', 'Dictation failed. Check microphone access or type the text.')}</span>
                : !pending && !recording && <span>{t('studio_operations.local_audio', 'Bee Flow transcribes audio locally. Review the text before submitting.')}</span>}
        </div>
    );
}
