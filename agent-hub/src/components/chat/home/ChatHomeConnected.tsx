// The chat home as a page shows it: with "Create an image" only where an image model is set up for this person
// (the composer settings say so; the same answer gates the "+" menu's Image row).
import { useComposerOrgSettings } from '@/api/queries/composerSettings';
import ChatHome, { type ChatHomeProps } from './ChatHome';

export default function ChatHomeConnected(props: Omit<ChatHomeProps, 'canCreateImage'>) {
    const { hasImageGen } = useComposerOrgSettings();
    return <ChatHome {...props} canCreateImage={hasImageGen} />;
}
export type { StarterChipId } from './ChatHome';
