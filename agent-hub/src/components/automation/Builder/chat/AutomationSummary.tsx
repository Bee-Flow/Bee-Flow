import { useId, useLayoutEffect, useRef } from 'react';
import { Info, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import useHeaderMenu from '../header/useHeaderMenu';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';

/**
 * Compact "what this automation does" affordance for the header title row: an
 * info button that opens a popover with the AI-authored markdown summary, so the
 * summary no longer takes a permanent row above the canvas.
 */
interface Props {
    label?: string;
    text?: string | null;
}

export default function AutomationSummary({ label, text }: Props) {
    const { open, anchorRef, close, setOpen } = useHeaderMenu();
    const { t } = useTranslation();
    const id = useId();
    const closeButton = useRef<HTMLButtonElement>(null);
    useLayoutEffect(() => {
        if (open) closeButton.current?.focus({ preventScroll: true });
    }, [open]);
    const dismiss = () => {
        close();
        anchorRef.current?.focus({ preventScroll: true });
    };
    if (!text || !text.trim()) return null;
    return (
        <div className="flex shrink-0">
            <button
                type="button"
                ref={anchorRef}
                aria-controls={open ? id : undefined}
                aria-haspopup="dialog"
                onClick={() => setOpen((o: boolean) => !o)}
                title={label}
                aria-label={label}
                aria-expanded={open}
                className={`grid size-6 place-items-center rounded-lg transition ${open ? 'bg-[var(--bg-secondary)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'}`}
            >
                <Info size={15} />
            </button>
            <AnchoredMenu role="dialog" aria-label={label} id={id} open={open}
                anchorRef={anchorRef} onClose={dismiss} align="left" width={440} maxHeight={420}
                className="p-3 text-[var(--text-primary)]"
                onBlur={event => {
                    if (event.relatedTarget && event.relatedTarget !== anchorRef.current && !event.currentTarget.contains(event.relatedTarget)) close();
                }}>
                <div className="flex items-center justify-between gap-3 mb-2">
                    <strong className="text-sm">{label}</strong>
                    <button ref={closeButton} className="grid place-items-center size-7 rounded-lg hover:bg-[var(--bg-tertiary)]"
                        type="button" aria-label={t('automations.build_tab.close', 'Close')} onClick={dismiss}>
                        <X size={16} />
                    </button>
                </div>
                <MarkdownRenderer content={text} className="text-sm leading-relaxed [overflow-wrap:anywhere] [&_p]:my-1 [&_ul]:my-1 [&_ul]:pl-4 [&_li]:my-0.5 [&_h1]:text-sm [&_h2]:text-sm [&_h3]:text-sm" />
            </AnchoredMenu>
        </div>
    );
}
