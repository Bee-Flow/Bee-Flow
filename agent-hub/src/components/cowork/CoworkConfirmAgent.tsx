/**
 * The agent a new task runs as, on the confirmation card (./CoworkConfirmCard.tsx): "Uses agent Contract reviewer:
 * you named it in your sentence · Change". Change offers the agents this person may run (the composer's own list,
 * server routes/cowork.js compose `agentChoices`) and "No agent", where the task can do without one. A task without
 * an agent says nothing here.
 */
import { useId, useState } from 'react';
import { isClockPayload, type ConfirmChoices, type ConfirmView } from './coworkConfirmModel';
import { FIELD, LINK_INLINE, META } from './coworkUi';
import type { CoworkSpec } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

interface Props {
    view: ConfirmView;
    spec: CoworkSpec | null;
    /** What the owner chose under Change; undefined while the composer's pick stands. */
    chosen: string | undefined;
    /** The organisation has fixed steps: a task on a new mail can then do without an agent. */
    steps: boolean;
    onChoose: (change: Partial<ConfirmChoices>) => void;
    t: TranslateFn;
}

export default function CoworkConfirmAgent({ view, spec, chosen, steps, onChoose, t }: Props) {
    const [changing, setChanging] = useState(false);
    const id = useId();
    const agentId = view.payload.agentId;
    if (!agentId) return null;
    const choices = spec?.agentChoices ?? [];
    const name = choices.find((a) => a.id === agentId)?.name ?? (agentId === spec?.agentId ? spec?.agentName : undefined) ?? agentId;
    const mayGoWithout = isClockPayload(view.payload) || steps;
    if (changing) {
        return (
            <p className={`m-0 ${META} flex flex-wrap items-center gap-2`} data-testid="cowork-confirm-agent">
                <label htmlFor={id}>{t('cowork_clarity.agent_label', 'Agent')}</label>
                <select id={id} className={FIELD} value={agentId} autoFocus onBlur={() => setChanging(false)}
                    onChange={(e) => { onChoose({ agentId: e.target.value }); setChanging(false); }}>
                    {!choices.some((a) => a.id === agentId) && <option value={agentId}>{name}</option>}
                    {choices.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                    {mayGoWithout && <option value="">{t('cowork_clarity.no_agent', 'No agent: Bee does it itself')}</option>}
                </select>
            </p>
        );
    }
    // The composer only picks an agent the sentence names; one chosen by hand needs no reason.
    const said = chosen === undefined
        ? t('cowork_clarity.uses_agent_named', 'Uses agent {name}: you named it in your sentence', { name })
        : t('cowork_clarity.uses_agent', 'Uses agent {name}', { name });
    return (
        <p className={`m-0 ${META}`} data-testid="cowork-confirm-agent">
            {said} · <button type="button" className={LINK_INLINE} onClick={() => setChanging(true)}>{t('cowork_home.confirm.change', 'Change')}</button>
        </p>
    );
}
