import { createRequire } from 'node:module';
import { imageReviewUrl, type ReviewQueue } from '../../../core/media/imageReview.mts';

const nodeRequire = createRequire(import.meta.url);

export async function reviewAppOutput(queue: ReviewQueue | undefined, bytes: Buffer, filename: string, operation: string): Promise<string> {
    if (queue) {
        try {
            const dataUrl = await imageReviewUrl(bytes);
            queue.push({ dataUrl, label: `[New ${operation} image ${filename}] Inspect this output before using it or replying. Check subject placement and framing.` });
            return 'Inspect the visual preview in the next message.';
        } catch (e) {
            const { bestEffort } = nodeRequire('../../../utils/bestEffort.js') as typeof import('../../../utils/bestEffort.js');
            bestEffort('AppStudioBuilder:output-image-review', e);
        }
    }
    return 'No visual preview was available to this model. Do not claim to have inspected the result.';
}
