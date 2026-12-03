// A setting that is on or off: an optional mark, a title and a line that wraps (never cut off on a phone), and the
// app's switch, named by the title.

import type { ReactNode } from 'react';
import Toggle from '@/components/shared/Toggle';

interface Props {
    icon?: ReactNode;
    label: string;
    description: string;
    checked: boolean;
    disabled?: boolean;
    strong?: boolean;
    onChange: (next: boolean) => void;
}

export default function SwitchRow({ icon, label, description, checked, disabled, strong, onChange }: Props) {
    return (
        <div className="flex items-start gap-3">
            {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
            <div className="min-w-0 flex-1">
                <p className={`m-0 text-[13.5px] leading-snug text-[var(--text-primary)] ${strong ? 'font-semibold' : 'font-medium'}`}>{label}</p>
                <p className="m-0 mt-0.5 text-[12.5px] leading-snug text-[var(--text-secondary)]">{description}</p>
            </div>
            <Toggle className="mt-0.5 shrink-0" checked={checked} disabled={disabled} onChange={onChange} ariaLabel={label} />
        </div>
    );
}
