import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';

export interface MoreLinkProps {
    label: string;
    onClick: () => void;
}

/** A button styled as a link: moving between tabs is state, not a URL. */
export function MoreLink({ label, onClick }: MoreLinkProps) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={cx(
                'inline-flex min-h-[44px] w-fit cursor-pointer items-center gap-1 rounded-[var(--ui-radius-sm)] border-0 bg-transparent p-0 font-medium text-[var(--ui-text)]',
                'underline decoration-[var(--ui-border-strong)] underline-offset-2 hover:decoration-[var(--ui-text)]',
                TEXT_SM, FOCUS_RING,
            )}
        >
            {label} <span aria-hidden="true">→</span>
        </button>
    );
}
