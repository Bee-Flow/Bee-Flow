import { createContext, useContext } from 'react';

/**
 * How a shared assignment (./task/CoworkTaskShared.tsx) opens: with Bee's conversation ('orb'), or at its tabs
 * ('advanced'). Nothing provides another value any more; 'chat' hides the orb where Cowork is shown inside a chat.
 */
type CoworkMode = 'orb' | 'chat' | 'advanced';
const DisplayMode = createContext<CoworkMode>('orb');
export const useCoworkMode = () => useContext(DisplayMode);
