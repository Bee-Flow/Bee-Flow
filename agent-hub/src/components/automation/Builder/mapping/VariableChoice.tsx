import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { startPathDrag } from './bindingDnd';

interface VariableChoiceProps {
    name: string;
    path: string;
    depth: number;
    expanded?: boolean;
    onToggle?: () => void;
    onPick?: ((path: string, opts: { raw: boolean }) => void) | null;
    onHover?: (active: boolean) => void;
    current?: boolean;
    used?: boolean;
    tree?: boolean;
    title?: string;
    children: ReactNode;
}

const INDENT = ['pl-1', 'pl-2', 'pl-5', 'pl-8', 'pl-11', 'pl-14', 'pl-16'];

/** Exploring a nested value and inserting it are independent keyboard actions. */
export function VariableChoice({
    name, path, depth, expanded, onToggle, onPick, onHover, current, used, tree, title, children,
}: VariableChoiceProps) {
    const { t } = useTranslation();
    const tone = current ? 'bg-[var(--bg-tertiary)] font-semibold' : used ? 'bg-[color-mix(in_srgb,var(--type-trigger)_7%,transparent)]' : '';
    return (
        <div
            className={`group flex items-center pr-2 text-xs select-none hover:bg-[var(--bg-secondary)] focus-within:bg-[var(--bg-secondary)] ${INDENT[Math.min(depth, INDENT.length - 1)]} ${tone}`}
            onMouseEnter={() => onHover?.(true)}
            onMouseLeave={() => onHover?.(false)}
            onFocus={() => onHover?.(true)}
            onBlur={() => onHover?.(false)}
        >
            {onToggle ? (
                <button
                    type="button"
                    data-expand-btn
                    aria-expanded={expanded}
                    aria-label={expanded
                        ? t('automation_canvas.collapse_value', 'Collapse {name}', { name })
                        : t('automation_canvas.expand_value', 'Expand {name}', { name })}
                    onClick={onToggle}
                    className="shrink-0 size-6 inline-flex items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]"
                >
                    {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
            ) : <span className="shrink-0 w-6" />}
            <button
                type="button"
                draggable
                onDragStart={e => startPathDrag(e, path)}
                data-field-path={tree ? path : undefined}
                title={title || path}
                aria-label={tree ? name : undefined}
                aria-current={current || undefined}
                onClick={e => onPick?.(path, { raw: e.altKey })}
                onKeyDown={e => {
                    // A keyboard-activated native click can lose the modifier.
                    if (e.altKey && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        onPick?.(path, { raw: true });
                    }
                }}
                className="flex items-center flex-1 min-w-0 gap-2 min-h-7 py-1 text-left rounded-md cursor-grab active:cursor-grabbing"
            >
                {children}
            </button>
        </div>
    );
}
