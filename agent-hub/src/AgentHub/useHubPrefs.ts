import { useCallback, useState } from 'react';
import scopedStorage from '../utils/scopedStorage';

/**
 * The chat preferences kept per user in local storage: the skills switched on
 * for chats (they hydrate once the user id is known), and the history mode,
 * which is always "all-chats" now.
 */
export default function useHubPrefs(userId: string | undefined) {
    // All chats, newest first, unless the person chose per agent: a list that
    // empties when no agent is picked reads as "my chats are gone".
    const [chatHistoryMode, setChatHistoryMode] = useState('all-chats');
    const [activeSkillIds, setActiveSkillIds] = useState<string[]>([]);
    // Hydrate from local storage once the user id is known (and again if it
    // changes), while rendering rather than in an effect: the stored values are
    // on the first painted frame. React fires child effects before the shell's,
    // so setCurrentUser has not run yet; setting it here is idempotent.
    const [hydratedFor, setHydratedFor] = useState<string | undefined>(undefined);
    if (userId && userId !== hydratedFor) {
        setHydratedFor(userId);
        scopedStorage.setCurrentUser(userId);
        // The chat-history setting is retired: the sidebar shows recent chats
        // for everyone, all chats are in Chats. A stored 'per-agent' is kept
        // (the one-time notice reads it) but no longer applied.
        const storedSkills = scopedStorage.getJSON<string[]>('activeSkillIds', null);
        if (Array.isArray(storedSkills)) setActiveSkillIds(storedSkills);
    }

    // Toggle one skill for chats (at most five at a time) and remember the choice.
    const handleToggleSkill = useCallback((skillId: string) => {
        setActiveSkillIds(prev => {
            const next = prev.includes(skillId)
                ? prev.filter(id => id !== skillId)
                : [...prev.slice(0, 4), skillId]; // max 5
            scopedStorage.setJSON('activeSkillIds', next);
            return next;
        });
    }, []);

    return { chatHistoryMode, setChatHistoryMode, activeSkillIds, setActiveSkillIds, handleToggleSkill };
}
