interface UserListSkeletonProps {
    rows?: number;
    showHeader?: boolean;
}

/**
 * Loading placeholder for a list of people — a header block over avatar-shaped
 * rows. Extracted from OrgUsersPanel so the Security People directory loads with
 * the same silhouette the Settings member list already uses.
 *
 * Deliberately NOT merged with the `TableSkeleton` in
 * pages/settings/OrgAcademyPanel.jsx: despite the shared name, that one renders
 * five plain bars for a progress table and has no avatar column. They look alike
 * only in the import list.
 *
 * The shapes are the kit Skeleton's: the subtle fill on the small radius, 1 px
 * --ui-border lines, and the pulse only for people who allow motion.
 */
export default function UserListSkeleton({ rows = 3, showHeader = true }: UserListSkeletonProps) {
    return (
        <div className="motion-safe:animate-pulse" data-testid="user-list-skeleton">
            {showHeader && (
                <div className="px-4 py-4 border-b border-[var(--ui-border)] flex justify-between">
                    <div className="space-y-2">
                        <div className="h-5 w-40 bg-[var(--ui-bg-subtle)] rounded-[var(--ui-radius-sm)]" />
                        <div className="h-3 w-64 bg-[var(--ui-bg-subtle)] rounded-[var(--ui-radius-sm)]" />
                    </div>
                </div>
            )}
            {Array.from({ length: rows }, (_, i) => (
                <div key={i} className="min-h-[var(--ui-height-row-2)] px-4 py-3 flex items-center gap-3 border-b border-[var(--ui-border)]">
                    <div className="size-9 rounded-full bg-[var(--ui-bg-subtle)]" />
                    <div className="flex-1 space-y-2">
                        <div className="h-3 w-32 bg-[var(--ui-bg-subtle)] rounded-[var(--ui-radius-sm)]" />
                        <div className="h-2.5 w-48 bg-[var(--ui-bg-subtle)] rounded-[var(--ui-radius-sm)]" />
                    </div>
                </div>
            ))}
        </div>
    );
}
