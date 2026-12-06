/**
 * The two places A2UI shows in a message (./A2uiSurface.tsx):
 *
 *   AnswerA2ui        under the AI's answer: the surfaces it created, in their latest state
 *   UserA2uiAction    in the person's message: the button they pressed, instead of the text the AI read
 */
import { MousePointerClick } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { friendlyActionName, userActionOf, type A2uiReply } from './actions';
import A2uiSurfaceView from './A2uiSurface';
import { a2uiConversationOf, surfacesOwnedBy, updatesOf } from './conversation';

interface Msg { id?: string; role?: string; content?: string; a2ui?: unknown; a2uiAction?: unknown; isStreaming?: boolean }

export function AnswerA2ui({ msg, allMessages, onReply, busy }: {
    msg: Msg;
    allMessages: readonly Msg[];
    onReply?: ((reply: A2uiReply) => void) | null;
    busy?: boolean;
}) {
    const messages = allMessages.length > 0 ? allMessages : [msg];
    const conv = a2uiConversationOf(messages);
    const surfaces = surfacesOwnedBy(conv, msg.id);
    if (surfaces.length === 0) return null;
    return (
        <>
            {surfaces.map(surface => (
                <A2uiSurfaceView
                    key={surface.surfaceId}
                    surface={surface}
                    updates={updatesOf(conv, surface.surfaceId)}
                    onReply={onReply ?? null}
                    busy={!!busy || !!msg.isStreaming}
                />
            ))}
        </>
    );
}

/** Whether a person's message is an A2UI action (it shows the action, not its text). */
export function isUserA2uiAction(msg: Msg): boolean {
    return userActionOf(msg) !== null;
}

export function UserA2uiAction({ msg }: { msg: Msg }) {
    const { t } = useTranslation();
    const action = userActionOf(msg);
    if (!action) return null;
    const said = action.userMessage || friendlyActionName(action.name) || t('chat_a2ui.pressed_button', 'Pressed a button');
    return (
        <p data-testid="a2ui-action" className={cx(TEXT_SM, 'not-prose m-0 flex min-w-0 items-center gap-1.5 font-medium')}>
            <MousePointerClick aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
            <span className="sr-only">{t('chat_a2ui.action_prefix', 'Pressed:')} </span>
            <span className="min-w-0 break-words">{said}</span>
        </p>
    );
}
