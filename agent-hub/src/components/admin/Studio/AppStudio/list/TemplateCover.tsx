/* A small, non-interactive sketch of the planner. The gallery never mounts an
 * app renderer, fetches actual projects or runs the starter's actions. */
export function TemplateCover() {
    return <svg viewBox="0 0 220 124" aria-hidden="true" className="hidden w-48 shrink-0 rounded-lg border border-[#cedbef] sm:block">
        <rect width="220" height="124" fill="#f3f6fc" />
        <path fill="#132443" d="M0 0H44V124H0Z" />
        <rect x="6" y="6" width="9" height="9" rx="3" fill="#76a4ff" />
        <path d="M19 11h20" stroke="#fff" strokeWidth="3" />
        <rect x="3" y="39" width="38" height="11" rx="2" fill="#295ba9" />
        {[23, 33, 44, 55, 66, 92, 103].map(y => <path key={y} d={`M7 ${y}h4m4 0h19`} stroke="#d9e8ff" strokeWidth="2" />)}
        <path d="M44 0H220V17H44Z" fill="#fff" />
        <rect x="181" y="4" width="26" height="9" rx="3" fill="#2967cd" />
        <path d="M52 9h52" stroke="#d5dff2" strokeWidth="4" strokeLinecap="round" />
        <path d="M52 27h39" stroke="#203054" strokeWidth="4" />
        <path d="M52 33h92" stroke="#bdcce3" strokeWidth="2" />
        <rect x="51" y="41" width="162" height="76" rx="4" fill="white" />
        {[88, 113, 138, 163, 188].map(x => <path key={x} d={`M${x} 41v76`} stroke="#e1e9f4" />)}
        {[53, 69, 85, 101].map(y => <g key={y} transform={`translate(0 ${y})`}>
            <path d="M51 0H213" stroke="#e1e9f4" /><circle cx="60" cy="8" r="4" fill="#cee0fe" />
            <path d="M67 8h14" stroke="#6b80a6" strokeWidth="2" />
        </g>)}
        {[94, 119, 144, 169, 194].map(x => <path key={x} d={`M${x} 47h12`} stroke="#8193b2" strokeWidth="2" />)}
        {[[91, 56, '#2967cd'], [116, 56, '#138579'], [166, 56, '#b45309'], [91, 72, '#138579'],
            [141, 72, '#5064bf'], [191, 72, '#2967cd'], [116, 88, '#c24147'], [141, 88, '#2967cd'],
            [166, 104, '#5064bf'], [191, 104, '#138579']].map(([x, y, color]) => <g key={String(x) + y} transform={`translate(${x} ${y})`} fill={String(color)}>
            <rect width="19" height="10" rx="2" opacity=".17" /><path d="M0 0h2v10H0zM5 3h11v1.5H5zM5 6h7v1H5z" />
        </g>)}
    </svg>;
}
