import { useState } from 'react';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { useBuildCue } from './BuildCueContext';
import StarterLayouts from './StarterLayouts';
import { useEditorChrome } from './EditorChromeContext';
import { componentTypeLabel } from './componentTypeText';
import { APP_COMPONENT_TYPES } from '../runtime/componentRegistry';
import type { SectionDropZoneProps } from './Canvas.types';
import { ArrowUpLeft, Database, Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

function AppSketch() {
    return (
        <div className="relative mb-1 flex h-[82px] w-40 items-center justify-center" aria-hidden>
            <div className="absolute inset-x-5 inset-y-2 -rotate-6 rounded-xl bg-[color-mix(in_srgb,var(--editor-accent)_14%,transparent)]" />
            <div className="relative grid h-[72px] w-28 grid-cols-[22px_1fr] overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] shadow-sm">
                <div className="flex flex-col items-center gap-1.5 bg-[var(--editor-accent)] py-2 text-white">
                    <Database size={12} />
                    {[1, 2, 3].map(n => <span className="h-0.5 w-2.5 rounded bg-current opacity-65" key={n} />)}
                </div>
                <svg viewBox="0 0 80 66" fill="currentColor" className="text-[var(--editor-accent)]">
                    <rect x="8" y="9" width="32" height="4" rx="2" opacity=".8" />
                    <rect x="8" y="18" width="52" height="3" rx="1.5" opacity=".22" />
                    {[12, 21, 14, 25, 19, 29].map((h, i) => <rect key={h} x={8 + i * 11} y={57 - h} width="8" height={h} rx="2" opacity={0.38 + i * 0.1} />)}
                </svg>
            </div>
            <span className="absolute right-2 top-0 rounded-lg bg-[var(--bg-primary)] p-1.5 text-[var(--editor-accent)] shadow-sm">
                <Sparkles size={20} />
            </span>
        </div>
    );
}

/** Open the same editable request as the side panel, retaining anything the author already wrote. */
export default function BlankAppStart({ onCompose, allowDrop = true }: { onCompose: () => void; allowDrop?: boolean }) {
    const { t } = useTranslation();
    const draft = useEditorChrome()?.askAi;
    return (
        <div className="studio-layout-picker flex flex-col items-center gap-2 text-center">
            <h2 className="text-xl font-semibold leading-tight tracking-tight">
                {t('studio_conversation.layout_start', 'Choose a starting point')}
            </h2>
            <p className="max-w-[28rem] text-[13px] leading-5 text-[var(--text-secondary)]">
                {t('studio_conversation.layout_hint', 'Pick a layout to add it to your request. You can edit the text before sending.')}
            </p>
            {draft && <StarterLayouts onDraft={draft} />}
            <button type="button" onClick={onCompose}
                className="inline-flex min-h-9 items-center gap-2 rounded-xl bg-[var(--text-primary)] px-4 py-2 text-sm font-medium text-[var(--text-on-ink)] hover:opacity-90">
                <ArrowUpLeft size={16} aria-hidden />
                {t('studio_workspace.start_request', 'Go to your request')}
            </button>
            {allowDrop && <span className="mt-4 text-xs text-[var(--text-secondary)]">
                {t('studio_workspace.start_by_hand', 'Or drag a component here to start by hand')}
            </span>}
        </div>
    );
}

/** While composing a new draft the controls are locked. The plan on the
 * canvas and the live status in the conversation carry actual progress. */
export function PreparingDraft() {
    const { t } = useTranslation();
    const cue = useBuildCue();
    const device = useOptionalAppEditor()?.previewDevice;
    const shots = cue?.running ? cue.previews : undefined;
    const preferred = device === 'phone' ? 'mobile' : device === 'tablet' ? 'tablet' : 'desktop';
    const src = shots?.[preferred] ?? shots?.desktop ?? shots?.tablet ?? shots?.mobile;
    const [failed, setFailed] = useState<string>();
    if (src && src !== failed) return (
        <figure className="m-0 flex w-full min-w-0 flex-col items-center gap-2">
            <figcaption className="text-xs text-[var(--text-secondary)]">
                {t('studio_conversation.draft_snapshot', 'Draft preview · Updates as the assistant builds')}
            </figcaption>
            <img src={src} draggable={false} onError={() => setFailed(src)}
                alt={t('studio_apps_edit.chat.screenshot_alt', 'Screenshot of the app')}
                className="h-auto max-w-full rounded-lg border border-[var(--border-default)]" />
        </figure>
    );
    return (
        <div className="flex w-full max-w-[410px] flex-col items-center gap-2 py-4 text-center">
            <AppSketch />
            <span className="text-lg font-semibold leading-tight tracking-tight text-[var(--text-primary)]">
                {t('studio_conversation.preparing_draft', 'Preparing your draft')}
            </span>
            <span className="text-[13px] leading-5 text-[var(--text-secondary)]">
                {t('studio_conversation.preparing_help', 'Your first screen will appear here. You can try it in Preview or select any part to adjust it in Edit.')}
            </span>
        </div>
    );
}

// The quickest way out of a blank page, straight on the placeholder. They add
// through exactly the same path as click-to-add in the ribbon.
const STARTER_CHIPS = ['heading', 'text', 'button'];

type Starters = Pick<SectionDropZoneProps, 'sectionId' | 'onAddStarter' | 'disabled'>;

export function StarterChips({ sectionId, onAddStarter, disabled }: Starters) {
    const { t } = useTranslation();
    return (
        <span className="flex flex-wrap items-center justify-center gap-1.5">
            {STARTER_CHIPS.filter((type) => APP_COMPONENT_TYPES[type]).map((type) => (
                <button
                    key={type}
                    type="button"
                    disabled={disabled}
                    onClick={() => onAddStarter(sectionId, type)}
                    className="rounded-full border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50 border-[var(--border-default)] text-[var(--text-secondary)]"
                >
                    {t('studio_apps_edit.canvas.add_type', 'Add {type}', { type: componentTypeLabel(type, t).toLowerCase() })}
                </button>
            ))}
        </span>
    );
}
