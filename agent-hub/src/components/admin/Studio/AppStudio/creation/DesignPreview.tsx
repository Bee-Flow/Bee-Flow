import type { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';

export type Preset = (typeof APP_DESIGN_PRESETS)[number];

/** A proportionate sketch of navigation, density, accents and chart treatment. No app data. */
export default function DesignPreview({ preset }: { preset?: Preset }) {
    if (!preset) return <FreeDesign />;
    const { dark, rail, side, accent, ink, paper, radius, step } = sketch(preset);
    return (
        <svg viewBox="0 0 160 92" aria-hidden="true" focusable="false" className="block w-full overflow-hidden rounded-[5px] aspect-[160/92]">
            <rect width="160" height="92" fill={dark ? '#101B27' : '#F3F5F8'} />
            {side ? (
                <g>
                    <rect width={rail ? 17 : 32} height="92" fill={dark ? paper : accent} />
                    <rect x="6" y="7" width="6" height="6" rx={radius} fill="white" />
                    {[0, 1, 2, 3].map((n) => <rect key={n} x="6" y={24 + n * 9} width={rail ? 5 : n === 3 ? 12 : 19} height="3" rx="1" fill="white" opacity={n ? '.5' : '1'} />)}
                </g>
            ) : (
                <g>
                    <rect width="160" height="14" fill={paper} />
                    <rect x="9" y="5" width="6" height="5" rx={radius} fill={accent} />
                    {[24, 50, 76].map((x) => <rect key={x} x={x} y="6" width="19" height="3" rx="1" fill={x === 24 ? accent : ink} opacity={x === 24 ? '1' : '.45'} />)}
                    <circle cx="149" cy="7" r="3" fill={accent} />
                </g>
            )}
            <g transform={side ? rail ? 'translate(25 10) scale(1.11 1)' : 'translate(39 10)' : 'translate(10 21) scale(1.23 .85)'}>
                <rect width="41" height="5" rx="1.5" fill={ink} />
                <rect x="91" y="-2" width="23" height="9" rx={radius} fill={accent} />
                <rect y="13" width="68" height="36" rx={radius} fill={paper} />
                <rect x="6" y="18" width="14" height="3" rx="1" fill={ink} opacity=".7" />
                <path d="M6 39 15 34 22 37 31 30 39 32 48 24 54 28 62 22V44H6Z" fill={accent} opacity=".13" />
                <path d="M6 39 15 34 22 37 31 30 39 32 48 24 54 28 62 22" fill="none" stroke={accent} strokeWidth="2" strokeLinejoin="round" />
                <rect x="73" y="13" width="41" height="36" rx={radius} fill={paper} />
                {[9, 15, 11, 19, 24].map((h, i) => <rect key={h} x={79 + i * 6.4} y={44 - h} width="4.3" height={h} rx={radius / 3} fill={accent} opacity={.5 + .125 * i} />)}
                <rect y="54" width="114" height="22" rx={radius} fill={paper} />
                {[0, 1, 2].map((n) => (
                    <g key={n} transform={`translate(6 ${58 + step * n})`}>
                        <rect width={n ? 30 - n * 4 : 19} height="2.6" rx="1" fill={ink} opacity=".54" />
                        <rect x="45" width="28" height="2.6" rx="1" fill={ink} opacity=".24" />
                        <rect x="88" width="14" height="2.6" rx="1" fill={accent} opacity=".68" />
                    </g>
                ))}
            </g>
        </svg>
    );
}

function sketch(preset: Preset) {
    const dark = preset.theme.appearance === 'dark';
    const rail = preset.navStyle === 'rail';
    const side = rail || preset.navStyle === 'sidebar';
    const accent = preset.theme.primary;
    const ink = dark ? '#E6F3F9' : '#203244';
    const paper = dark ? '#1B2B3C' : '#FFFFFF';
    const radius = radiusOf(preset);
    const step = preset.theme.density === 'compact' ? 5 : 6;
    return { dark, rail, side, accent, ink, paper, radius, step };
}

function radiusOf(preset: Preset) {
    return ({ none: 0, sm: 1.5, md: 2.5, lg: 4, xl: 6 } as Record<string, number>)[preset.theme.radius] ?? 2.5;
}

function FreeDesign() {
    return (
        <svg viewBox="0 0 160 92" aria-hidden="true" focusable="false" className="block w-full overflow-hidden rounded-[5px] aspect-[160/92]">
            <rect width="160" height="92" fill="#ECF4F7" />
            <g transform="rotate(-10 76 48)">
                <rect x="25" y="19" width="66" height="47" rx="6" fill="#19699B" />
                <rect x="32" y="25" width="27" height="3" rx="1" fill="#FFFFFF" />
                <path d="M33 53L46 44L54 49L71 36" stroke="#9BD9F7" strokeWidth="3" fill="none" />
            </g>
            <g transform="rotate(8 95 51)">
                <rect x="65" y="24" width="65" height="52" rx="6" fill="#FFFFFF" stroke="#BED1D9" />
                <circle cx="83" cy="42" r="10" stroke="#0E826E" fill="none" strokeWidth="5" strokeDasharray="48 20" />
                <rect x="101" y="38" width="19" height="3" rx="1" fill="#234457" />
                <rect x="101" y="44" width="11" height="3" rx="1" fill="#83A8B6" />
                <path d="M74 61H122M74 66H105" strokeWidth="2.5" stroke="#CEDFE6" />
            </g>
            <path d="M124 9Q125 20 136 21Q125 22 124 33Q123 22 112 21Q123 20 124 9Z" fill="#BD630E" />
        </svg>
    );
}
