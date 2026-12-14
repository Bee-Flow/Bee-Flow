import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { RefObject } from 'react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import { EDGE_COLOR_KEYS, resolveEdgeColor } from './edgeColors';

export const edgeColourNames = (t: TranslateFn): Record<string, string> => ({
    blue: t('automation_library.blue', 'blue'),
    green: t('automation_library.green', 'green'),
    amber: t('automation_library.amber', 'amber'),
    orange: t('automation_library.orange', 'orange'),
    rose: t('automation_library.rose', 'rose'),
    red: t('automation_library.red', 'red'),
    cyan: t('automation_library.cyan', 'cyan'),
    slate: t('automation_library.slate', 'slate'),
});

interface EdgeColourMenuProps {
    anchorRef: RefObject<HTMLButtonElement | null>;
    value?: string | null;
    onSelect: (key: string | null) => void;
    onClose: () => void;
}

/** Keep the targets the same size at every zoom, including near the edge of the canvas. */
export function EdgeColourMenu({ anchorRef, value, onSelect, onClose }: EdgeColourMenuProps) {
    const { t } = useTranslation();
    return (
        <AnchoredMenu
            open
            anchorRef={anchorRef}
            onClose={onClose}
            role="menu"
            aria-label={t('automations.edges.colour_this_connection', 'Colour this connection')}
            aria-orientation="horizontal"
            data-edge-palette=""
            width={270}
            className="flex items-center justify-between p-1.5"
            onKeyDown={event => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                event.stopPropagation();
                const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
                const index = buttons.findIndex(button => button === document.activeElement);
                buttons[(index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
            }}
        >
            <EdgeColourChoices value={value} onSelect={key => { onSelect(key); onClose(); }} />
        </AnchoredMenu>
    );
}

/** The palette is shared by the edge menu and the per-workflow colour rules. */
export function EdgeColourChoices({ value, onSelect, rule }: Pick<EdgeColourMenuProps, 'value' | 'onSelect'> & { rule?: string }) {
    const { t } = useTranslation();
    const colours = edgeColourNames(t);
    return (
        <>
            {[...EDGE_COLOR_KEYS, null].map(key => {
                const label = rule ? key
                    ? t('automation_canvas.rule_colour', 'Colour {name} {colour}', { name: rule, colour: colours[key] || key })
                    : t('automation_canvas.rule_auto', 'Colour {name} automatically', { name: rule })
                    : key
                    ? t('automation_library.line_colour', 'Colour this connection {colour}', { colour: colours[key] || key })
                    : t('automations.edges.automatic_colour', 'Automatic colour');
                return (
                    <button
                        key={key || 'auto'}
                        type="button"
                        role={rule ? undefined : "menuitemradio"}
                        title={label}
                        aria-label={label}
                        aria-checked={rule ? undefined : (value || null) === key}
                        aria-pressed={rule ? (value || null) === key : undefined}
                        onClick={event => { event.stopPropagation(); onSelect(key); }}
                        className="flex size-7 items-center justify-center rounded-full hover:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] ring-inset ring-[var(--text-primary)] aria-checked:ring-1 aria-pressed:ring-1"
                    >
                        {key ? (
                            <span className="size-4 rounded-full shadow-xs" style={{ backgroundColor: resolveEdgeColor(key) ?? undefined }} />
                        ) : (
                            <span className="relative size-4 rounded-full border border-[var(--text-tertiary)] overflow-hidden">
                                <span className="absolute inset-x-0 top-1/2 rotate-45 border-t border-[var(--text-tertiary)]" />
                            </span>
                        )}
                    </button>
                );
            })}
        </>
    );
}
