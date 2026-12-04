import { useState } from 'react';
import { useImageWanted } from './composerHandoff';
import { useStoredSwitch } from '@/hooks/useStoredSwitch';

/**
 * The composer's Image switch: the person's stored choice, or on for this chat alone when a picture was opened for
 * editing from Documents (the stored choice is not touched). Switching it by hand sets the stored choice.
 */
export function useImageSwitch(): [boolean, (on: boolean) => void] {
    const [stored, setStored] = useStoredSwitch('imageSwitchOn');
    const [forced, setForced] = useState(false);
    useImageWanted(() => setForced(true));
    return [stored || forced, (on) => { setForced(false); setStored(on); }];
}
