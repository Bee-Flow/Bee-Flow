import { useCallback, useEffect, useMemo, useState } from 'react';
import { placeQuestionKeeper } from '@/utils/questionKeeper';

/** The question a panel's chat left unanswered (a failed turn, a reload): offered in its field once, then let go. */
export default function useUnsentQuestion(place: string) {
    const keeper = useMemo(() => placeQuestionKeeper(place), [place]);
    const [unsent, setUnsent] = useState(() => keeper.peek());
    useEffect(() => { keeper.forget(); }, [keeper]);
    const onUnsentShown = useCallback(() => setUnsent(''), []);
    return { keeper, unsent, onUnsentShown };
}
