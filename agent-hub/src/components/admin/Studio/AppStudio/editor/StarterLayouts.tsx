import { ArrowUpRight } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import './starterLayouts.css';

function Overview() {
    return (
        <g>
            {[18, 72, 126].map((x, i) => <g key={x}>
                <rect x={x} y="35" rx="4" width="48" height="27" opacity=".09" />
                <rect x={x + 6} y="40" rx="1.5" width="24" height="3" opacity=".45" />
                <rect x={x + 6} y="48" rx="2" width={13 + 6 * i} height="7" />
            </g>)}
            <path d="M18 106H174M18 87H174M18 69H174" fill="none" stroke="currentColor" opacity=".16" />
            <path d="M18 102C40 102 36 83 56 88S81 99 97 83S122 72 133 80S152 75 174 68V106H18Z" opacity=".12" />
            <path d="M18 102C40 102 36 83 56 88S81 99 97 83S122 72 133 80S152 75 174 68" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" fill="none" />
            <circle cx="97" cy="83" r="3" className="studio-layout-paper" stroke="currentColor" strokeWidth="2" />
        </g>
    );
}

function Board() {
    return (
        <g>
            {[18, 72, 126].map((x, i) => <g key={x} transform={`translate(${x} 34)`}>
                <rect width="48" height="74" rx="4" opacity=".10" />
                <rect x="4" y="6" rx="1.5" width="25" height="3" opacity=".82" />
                {Array.from({ length: i === 1 ? 1 : 2 }, (_, row) => (
                    <g key={row} transform={`translate(4 ${13 + row * 29})`}>
                        <rect width="40" height="25" rx="3" className="studio-layout-paper" />
                        <rect x="4" y="5" rx="1.5" width={i === 1 ? 21 : 29} height="3" opacity=".6" />
                        <rect x="4" y="11" rx="1" width="21" height="2" opacity=".26" />
                        <circle cx="33" cy="18" r="3" opacity={row ? '.42' : '.85'} />
                        <rect x="4" y="16" width="12" height="4" rx="2" opacity=".3" />
                    </g>
                ))}
            </g>)}
        </g>
    );
}

function Intake() {
    return (
        <g>
            <rect x="18" y="35" width="51" height="73" rx="4" opacity=".12" />
            {[46, 65, 84].map((y, i) => <g key={y} transform={`translate(26 ${y})`} opacity={i === 0 ? 1 : .45}>
                <circle r="3" cx="3" cy="2" />
                <rect x="12" width="19" height="4" rx="2" />
            </g>)}
            {[35, 54, 73].map(y => <g key={y}>
                <rect x="79" y={y} width="29" height="3" rx="1.5" opacity=".78" />
                <rect x="79" y={y + 6} width="94" height="9" rx="2" fill="none" stroke="currentColor" opacity=".4" />
            </g>)}
            <rect x="130" y="95" width="43" height="12" rx="3" />
            <path d="M145 101H157M154 98L157 101 154 104" className="studio-layout-paper-line" fill="none" strokeWidth="1.5" />
        </g>
    );
}

function layouts(t: TranslateFn) {
    return [
        {
            id: 'overview', Drawing: Overview, label: t('studio_conversation.layout_overview', 'Overview'),
            prompt: t('studio_conversation.layout_overview_text', 'Start with a dashboard. Show key figures, a trend over time and the underlying records. Let me filter by date and open a record. Ask which source to use if it is unclear.'),
        },
        {
            id: 'board', Drawing: Board, label: t('studio_conversation.layout_board', 'Task board'),
            prompt: t('studio_conversation.layout_board_text', 'Start with a board for the team. Show tasks by status, owner and due date. Let people create, assign and complete tasks and check what is overdue.'),
        },
        {
            id: 'intake', Drawing: Intake, label: t('studio_conversation.layout_intake', 'Intake form'),
            prompt: t('studio_conversation.layout_intake_text', 'Start with a request form. Validate the required fields, confirm receipt and let authorised staff track and process each request in a private overview.'),
        },
    ];
}

/** Static sketches, independent of the draft. Only the person's Send starts
 * a model request. The sketches never insert records or change a layout. */
export default function StarterLayouts({ onDraft }: { onDraft: (text: string) => void }) {
    const { t } = useTranslation();
    return (
        <div className="studio-starter-layouts">
            {layouts(t).map(({ id, Drawing, label, prompt }) => (
                <button key={id} type="button" className="studio-layout" data-layout={id}
                    onClick={() => onDraft(prompt)} title={prompt}>
                    <svg aria-hidden viewBox="0 0 192 124" fill="currentColor" focusable="false">
                        <rect x="9" y="9" width="174" height="108" className="studio-layout-paper" rx="6" />
                        <circle cx="22" cy="21" r="4" />
                        <rect x="30" y="19" width="37" height="4" rx="2" opacity=".66" />
                        <circle cx="168" cy="21" r="5" opacity=".34" />
                        <Drawing />
                    </svg>
                    <span>{label}<ArrowUpRight size={14} aria-hidden /></span>
                </button>
            ))}
        </div>
    );
}
