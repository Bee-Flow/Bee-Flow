import { ChevronDown, Plus } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { CompactComponentBar } from './ComponentRibbon';
import { usePaneEscape } from './usePaneEscape';
import { useEditorChrome } from './EditorChromeContext';

/** A single entry point beside the screen tabs. The existing click and drag
 * tools remain mounted while working, including when a search has focus. */
export default function InsertTools({ onCommit, disabled }: { onCommit?: (def: AppDefinition) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const panel = useId();
    const tools = usePaneEscape<HTMLDivElement>(expanded, () => {
        setExpanded(false);
        trigger.current?.focus();
    });
    const chrome = useEditorChrome();
    if (!chrome?.hasAssistant) return <CompactComponentBar onCommit={onCommit} />;
    return (
        <>
            <button type="button" ref={trigger} aria-controls={panel} aria-expanded={expanded}
                disabled={!expanded && disabled} onClick={() => setExpanded(open => !open)}
                className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50">
                <Plus size={14} aria-hidden />
                {t('studio_conversation.insert', 'Insert')}
                <ChevronDown size={13} aria-hidden className={expanded ? 'rotate-180' : ''} />
            </button>
            <div ref={tools} id={panel} hidden={!expanded} role="group" aria-label={t('studio_conversation.insert', 'Insert')}
                className="w-full min-w-0 basis-full border-t border-[var(--border-default)] pt-1.5">
                {expanded && <div className="flex flex-wrap items-center gap-1.5">
                    <CompactComponentBar onCommit={onCommit} />
                </div>}
            </div>
        </>
    );
}
