// Small building blocks shared by the sections of the integrations admin
// panel: a status chip, a save button with its spinner, a "what it can do"
// list and a quiet note. Colours come from the theme tokens only.

import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { CHIP, CHIP_SUCCESS, HINT } from '@/components/mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/** A small chip: green when `on`, neutral otherwise. */
export function StatusChip({ on = true, children }: { on?: boolean; children: ReactNode }) {
    return <span className={on ? CHIP_SUCCESS : CHIP}>{children}</span>;
}

interface SaveButtonProps {
    saving: boolean;
    disabled?: boolean;
    onClick: () => void;
    children: ReactNode;
    /** Shown instead of the check mark while not saving. */
    icon?: ReactNode;
    id?: string;
}

/** The primary action of a group: a spinner while it runs. */
export function SaveButton({ saving, disabled, onClick, children, icon, id }: SaveButtonProps) {
    return (
        <Button variant="primary" id={id} onClick={onClick} busy={saving} disabled={disabled}>
            {saving ? null : (icon ?? <Check className="size-4" aria-hidden="true" />)}
            {children}
        </Button>
    );
}

/** A plain list of what a provider does (the emoji leaders stay in the texts). */
export function Capabilities({ title, children }: { title: ReactNode; children: ReactNode }) {
    return (
        <div className="px-4 py-3">
            <h4 className={cx('m-0 mb-1 font-medium text-[var(--ui-text)]', TEXT_MD)}>{title}</h4>
            <ul className={cx('m-0 flex list-none flex-col gap-1 p-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{children}</ul>
        </div>
    );
}

/** A one-line hint under a control, with room for a link. */
export function Hint({ children }: { children: ReactNode }) {
    return <p className={`m-0 ${HINT}`}>{children}</p>;
}

/** Link class for an external console or docs page inside a hint. */
export const HINT_LINK = 'underline hover:text-[var(--ui-text)]';
