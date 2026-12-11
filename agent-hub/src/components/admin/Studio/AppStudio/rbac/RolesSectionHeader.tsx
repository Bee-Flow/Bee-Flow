import type { SectionHeaderProps } from './RolesManager.types';

/** The heading of a section of the roles view, with its icon and an optional action on the right. */
export default function SectionHeader({ icon, title, children }: SectionHeaderProps) {
    return (
        <div className="flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                <span className="text-[var(--text-tertiary)]">{icon}</span>
                {title}
            </h3>
            {children}
        </div>
    );
}
