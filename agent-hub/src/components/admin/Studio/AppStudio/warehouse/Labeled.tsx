/**
 * A field with its label tied to it (htmlFor and id), for the source wizard and the source panel:
 * a screen reader names the field by the label, and a click on the label focuses it.
 */
import { useId } from 'react';
import type { ReactNode } from 'react';

const FIELD_LABEL = 'flex flex-col gap-1 text-xs text-[var(--text-secondary)]';

export default function Labeled({ label, children }: { label: string; children: (id: string) => ReactNode }) {
    const id = useId();
    return (
        <div className={FIELD_LABEL}>
            <label htmlFor={id}>{label}</label>
            {children(id)}
        </div>
    );
}
