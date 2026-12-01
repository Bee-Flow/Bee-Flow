// The chat home as a page shows it: with "Create an image" only where an image model is set up for this person
// (the composer settings say so; the same answer gates the "+" menu's Image row), and "Fill in a template" only
// once there is a template to fill in (the picker reads the same query).
import { useComposerOrgSettings } from '@/api/queries/composerSettings';
import { useMyTemplatesQuery } from '@/api/queries/projectContent';
import ChatHome, { type ChatHomeProps } from './ChatHome';

export default function ChatHomeConnected(props: Omit<ChatHomeProps, 'canCreateImage' | 'canFillTemplate'>) {
    const { hasImageGen } = useComposerOrgSettings();
    const templates = useMyTemplatesQuery(true);
    return <ChatHome {...props} canCreateImage={hasImageGen} canFillTemplate={(templates.data?.templates.length ?? 0) > 0} />;
}
export type { StarterChipId } from './ChatHome';
