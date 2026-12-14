/* A small, non-interactive sketch of the planner. The gallery never mounts an
 * app renderer, fetches actual projects or runs the starter's actions. */
export function TemplateCover() {
    return <svg viewBox="0 0 220 124" aria-hidden="true" className="hidden w-48 shrink-0 rounded-lg border border-[var(--border-default)] sm:block">
        <rect width="220" height="124" fill="var(--bg-secondary)" />
        <path fill="var(--ui-primary)" d="M0 0H44V124H0Z" />
        <rect x="6" y="6" width="9" height="9" rx="3" fill="var(--ui-accent)" />
        <path d="M19 11h20" stroke="var(--ui-on-primary)" strokeWidth="3" />
        <rect x="3" y="39" width="38" height="11" rx="2" fill="var(--ui-info)" />
        {[23, 33, 44, 55, 66, 92, 103].map(y => <path key={y} d={`M7 ${y}h4m4 0h19`} stroke="var(--ui-on-primary)" strokeWidth="2" />)}
        <path d="M44 0H220V17H44Z" fill="var(--bg-card)" />
        <rect x="181" y="4" width="26" height="9" rx="3" fill="var(--ui-info)" />
        <path d="M52 9h52" stroke="var(--border-default)" strokeWidth="4" strokeLinecap="round" />
        <path d="M52 27h39" stroke="var(--text-primary)" strokeWidth="4" />
        <path d="M52 33h92" stroke="var(--border-default)" strokeWidth="2" />
        <rect x="51" y="41" width="162" height="76" rx="4" fill="var(--bg-card)" />
        {[88, 113, 138, 163, 188].map(x => <path key={x} d={`M${x} 41v76`} stroke="var(--border-default)" />)}
        {[53, 69, 85, 101].map(y => <g key={y} transform={`translate(0 ${y})`}>
            <path d="M51 0H213" stroke="var(--border-default)" /><circle cx="60" cy="8" r="4" fill="var(--ui-info-soft)" />
            <path d="M67 8h14" stroke="var(--text-secondary)" strokeWidth="2" />
        </g>)}
        {[94, 119, 144, 169, 194].map(x => <path key={x} d={`M${x} 47h12`} stroke="var(--text-muted)" strokeWidth="2" />)}
        {[[91, 56, 'var(--ui-info)'], [116, 56, 'var(--ui-success)'], [166, 56, 'var(--ui-warning)'], [91, 72, 'var(--ui-success)'],
            [141, 72, 'var(--ui-accent-ink)'], [191, 72, 'var(--ui-info)'], [116, 88, 'var(--ui-danger)'], [141, 88, 'var(--ui-info)'],
            [166, 104, 'var(--ui-accent-ink)'], [191, 104, 'var(--ui-success)']].map(([x, y, color]) => <g key={String(x) + y} transform={`translate(${x} ${y})`} fill={String(color)}>
            <rect width="19" height="10" rx="2" opacity=".17" /><path d="M0 0h2v10H0zM5 3h11v1.5H5zM5 6h7v1H5z" />
        </g>)}
    </svg>;
}
