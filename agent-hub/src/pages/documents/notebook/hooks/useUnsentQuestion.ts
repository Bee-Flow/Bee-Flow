import { useCallback, useEffect, useMemo, useState } from 'react';
import { placeQuestionKeeper } from '@/utils/questionKeeper';

/**
 * The question a panel's chat left unanswered (a failed turn, a reload): offered in its field once, then let go.
 * One that a closed panel's stream is still answering is neither offered nor let go: should that answer fail, it is offered next time.
 */
export default function useUnsentQuestion(place: string) {
    const keeper = useMemo(() => placeQuestionKeeper(place), [place]);
    const [unsent, setUnsent] = useState(() => keeper.peek());
    useEffect(() => { if (!keeper.isAnswering()) keeper.forget(); }, [keeper]);
    const onUnsentShown = useCallback(() => setUnsent(''), []);
    return { keeper, unsent, onUnsentShown };
}
