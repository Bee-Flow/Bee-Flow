/**
 * The next step of the moment an assignment is at (./taskMoment.ts), as buttons: one primary, and the quiet ones beside
 * it. The orb and the advanced view show the same ones; what they do is handed in by the page (`MomentDoes`).
 */
import { FileText } from 'lucide-react';
import { settingsPathForTab } from '@/authedApp/settingsRoutes';
import type { TranslateFn } from '@/hooks/useTranslation';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, LINK_INLINE } from '../coworkUi';
import type { OrbView } from './CoworkTaskOrb';
import { Failure } from './taskUi';
import type { MomentAction, TaskMoment } from './taskMoment';

export interface MomentDoes {
    open: (view: OrbView) => void;
    act: Record<Exclude<MomentAction['do'], 'open' | 'sign_in'>, () => void>;
    /** Something of it is being done already: nothing is started twice. */
    busy: boolean;
    error: unknown;
}

function ActionButton({ action, className, does }: { action: MomentAction; className: string; does: MomentDoes }) {
    if (action.do === 'sign_in') return <a className={className} href={settingsPathForTab('integrations')}>{action.label}</a>;
    if (action.do === 'open') {
        return <button type="button" className={className} data-opens={action.view} onClick={() => does.open(action.view)}>
            {action.view === 'result' && className === LINK_INLINE && <FileText aria-hidden="true" size={15} />}{action.label}
        </button>;
    }
    const { act } = does;
    return <button type="button" className={className} disabled={does.busy} onClick={act[action.do]} data-testid={`cowork-moment-${action.do}`}>{action.label}</button>;
}

/** `hidePrimary`: what is asked is decided right there on the page, so the way to it is not offered beside it. */
export default function MomentActions({ moment, does, hidePrimary = false, t }: { moment: TaskMoment; does: MomentDoes; hidePrimary?: boolean; t: TranslateFn }) {
    const primary = hidePrimary ? null : moment.primary;
    if (!primary && moment.more.length === 0) return null;
    const main = primary?.do === 'stop' ? BUTTON_SECONDARY : BUTTON_PRIMARY;
    return <div className="cowork-moment-actions flex flex-wrap items-center justify-center gap-2">
        {primary && <ActionButton action={primary} className={main} does={does} />}
        {moment.more.map((action) => <ActionButton key={action.label} action={action} className={LINK_INLINE} does={does} />)}
        <Failure error={does.error} t={t} />
    </div>;
}
