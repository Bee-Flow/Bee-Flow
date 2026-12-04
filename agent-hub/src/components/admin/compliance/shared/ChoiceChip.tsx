import { Check } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

/**
 * ChoiceChip: one option of a multiple choice drawn as a chip (the legal
 * bases of the setup and of Settings). The kit's FilterChip look: 32 high,
 * 13 px, fully round, the chosen one a fill and the ink with a tick; the rest
 * a hairline. A toggle button (`aria-pressed`); it carries a test id and
 * `data-checked`, which the kit chip has no room for.
 */
interface ChoiceChipProps {
    label: string;
    selected: boolean;
    onToggle: () => void;
    testId?: string;
}

export default function ChoiceChip({ label, selected, onToggle, testId }: ChoiceChipProps) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            data-checked={selected || undefined}
            onClick={onToggle}
            data-testid={testId}
            className={cx(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 transition-colors duration-[var(--ui-motion-fast)]',
                selected
                    ? 'border-transparent bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]'
                    : 'border-[var(--ui-border)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]',
                TEXT_SM,
                FOCUS_RING,
            )}
        >
            {selected && <Check className="size-4 shrink-0" aria-hidden="true" />}
            {label}
        </button>
    );
}
