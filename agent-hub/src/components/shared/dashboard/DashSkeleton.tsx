interface DashSkeletonProps {
    tiles?: number;
    cards?: number;
    testId?: string;
}

/** What a dashboard looks like before its first answer: tiles, then cards. */
export default function DashSkeleton({ tiles = 4, cards = 3, testId }: DashSkeletonProps) {
    const block = (key: string, height: string) => (
        <div key={key} className={`${height} animate-pulse rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]`} />
    );
    return (
        <div className="space-y-4" role="status" aria-busy="true" data-testid={testId}>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {Array.from({ length: tiles }, (_, i) => block(`t${i}`, 'h-[84px]'))}
            </div>
            {Array.from({ length: cards }, (_, i) => block(`c${i}`, 'h-[140px]'))}
        </div>
    );
}
