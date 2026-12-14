import { Check, Play } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { Task } from './config';

/** A small, labelled example with no axes or invented metrics. Never used as the app's output. */
function Illustration({ task }: { task: Task }) {
    if (task === 'budget') return <>
        {[0, 1, 2, 3].map((i) => <g key={i} transform={'translate(' + (42 + i * 64) + ' 0)'}>
            <rect x={0} width={34} height={24 + i * 12} y={69 - i * 12} rx={4} fill={i === 1 ? 'currentColor' : 'var(--studio-teal)'} opacity={i === 1 ? .2 : .82} />
            {i !== 1 && <Check size={16} x={9} y={95} stroke="var(--studio-teal)" />}
        </g>)}
    </>;
    if (task === 'assignment') return <>
        {[0, 1, 2].map((i) => <g key={i}>
            <path d={'M110 ' + (22 + i * 38) + 'h16c32 0 16 ' + (i === 2 ? -76 : 38) + ' 48 ' + (i === 2 ? -76 : 38) + 'h16'} />
            <rect x="65" y={11 + i * 38} width="45" height="22" rx="4" fill="var(--studio-surface)" />
            <circle cx="202" cy={22 + i * 38} r="11" stroke="var(--studio-teal)" />
        </g>)}
    </>;
    if (task === 'route') return <>
        <path d="M58 62 100 19 186 41 247 26 229 84 120 102Z" strokeDasharray="5 5" />
        {[[58, 62], [100, 19], [186, 41], [247, 26], [229, 84], [120, 102]].map(([x, y], i) =>
            <circle key={x} cx={x} cy={y} r={i ? 5 : 8} fill={i ? 'var(--studio-surface)' : 'var(--studio-teal)'} />)}
    </>;
    if (task === 'predict') return <>
        <path d="M28 103L267 14" strokeDasharray="5 5" />
        {[74, 81, 92, 63, 54, 72, 59, 38, 42, 18].map((y, i) => <circle key={y} cx={43 + i * 23} cy={y} r={4} fill="currentColor" opacity=".6" />)}
        <circle cx="213" cy="34" r="7" strokeWidth="3" stroke="var(--studio-teal)" fill="var(--studio-surface)" />
    </>;
    if (task === 'detect_anomalies') return <>
        <rect x="20" y="52" width="260" height="40" fill="currentColor" stroke="none" opacity=".08" />
        <path d="M20 72H280" strokeDasharray="3 5" opacity=".6" />
        <path d="M20 72 46 63 72 81 98 68 124 78 150 66 176 20 202 72 228 68 254 76 280 60" />
        <circle cx="176" cy="20" r="6" fill="var(--studio-surface)" stroke="var(--studio-amber)" strokeWidth="3" />
    </>;
    return <>
        <path d="M14 92 44 71 74 87 104 49 134 63 164 48 194 55" />
        <path d="M194 55 224 33 254 43 284 15" stroke="var(--studio-teal)" strokeDasharray="6 6" />
        <circle cx="194" cy="55" r="4" fill="currentColor" />
        <circle cx="284" cy="15" r="4" fill="var(--studio-teal)" stroke="none" />
    </>;
}

export default function Guide({ task }: { task: Task }) {
    const { t } = useTranslation();
    return <div className="sa-guide">
        <svg aria-hidden viewBox="0 0 300 120" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <Illustration task={task} />
        </svg>
        <span>{t('studio_analysis.example')}</span>
        <h3>{t('studio_analysis.' + task + '_title')}</h3>
        <p>{t('studio_analysis.' + task + '_guide')}</p>
        <p><Play size={14} aria-hidden />{t('studio_analysis.preview_help')}</p>
    </div>;
}
