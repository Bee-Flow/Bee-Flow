// What a scenario's "Try it" and a lesson row do, shared by the Learning Center page and the help panel of each
// surface. Both are moves the app already knows: the lesson player listens for LESSON_PLAYER_OPEN_EVENT, a new chat
// takes a typed prompt through the composer handoff, and a route is an address for the app's navigation.
import { openChatWithPrompt } from '@/components/chat/composerHandoff';
import { LESSON_PLAYER_OPEN_EVENT } from '../lessons';
import type { Scenario } from '../scenarios';

export type LessonLayout = 'docked' | null;

/** Open the lesson player; `docked` plays it beside the app, so the surface stays usable while learning. */
export function openLessonPlayer(lessonId: string, { courseId = null, layout = null }: { courseId?: string | null; layout?: LessonLayout } = {}): void {
    window.dispatchEvent(new CustomEvent(LESSON_PLAYER_OPEN_EVENT, { detail: { lessonId, courseId, layout } }));
}

export interface TryScenarioDeps {
    /** Go to an address inside the app. */
    navigate: (path: string) => void;
    /** Open a new chat with this text in its composer, not sent. */
    openChat?: (prompt: string) => void;
}

/** "Try it": a chat scenario opens a new chat with its prompt typed in (not sent); a route scenario goes to its page. */
export function tryScenario(scenario: Scenario, prompt: string, { navigate, openChat = openChatWithPrompt }: TryScenarioDeps): void {
    if (scenario.try.kind === 'chat') {
        openChat(prompt);
        return;
    }
    navigate(scenario.try.path);
}
