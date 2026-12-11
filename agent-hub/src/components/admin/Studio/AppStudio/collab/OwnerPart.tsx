import { Lock } from 'lucide-react';

/**
 * In place of a part of the editor that is the owner's (collab/buildRights.ts): one plain line that
 * says so, in the panel's own words. A builder sees what the part is and who does it, never a
 * button that is then refused.
 */
export default function OwnerPart({ text }: { text: string }) {
    return (
        <p className="flex items-start gap-1.5 text-xs text-[var(--text-tertiary)]" role="note" data-owner-part="true">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{text}</span>
        </p>
    );
}
