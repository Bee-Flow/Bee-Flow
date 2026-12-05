/**
 * Which images of an answer are material for a file the same answer built, and which are a result of their own:
 * the web's own rule (mirror/imagesUsedInFiles.ts), read off the phone's message, whose tool calls are `tools`.
 */

import type { ChatImage, ChatMessage } from './types';
import { splitImagesUsedInFiles as split } from '../mirror/imagesUsedInFiles';

export function splitImagesUsedInFiles(msg: Pick<ChatMessage, 'images' | 'files' | 'tools'>): { shown: ChatImage[]; used: ChatImage[] } {
    return split({ images: msg.images, files: msg.files, toolHistory: msg.tools });
}
