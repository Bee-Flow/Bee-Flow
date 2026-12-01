import { createRequire } from 'node:module';
import { gptImageSize } from './gptImageSize.mts';

const nodeRequire = createRequire(import.meta.url);
type CreateClient = import('./openai.js')['createClient'];

function createOpenAIClient(apiKey: string, options: Parameters<CreateClient>[1]): ReturnType<CreateClient> {
    const { openaiAdapter } = nodeRequire('./index') as { openaiAdapter: Pick<import('./openai.js'), 'createClient'> };
    return openaiAdapter.createClient(apiKey, options);
}

interface ImageInput {
    model: string;
    prompt: string;
    aspectRatio: string;
    euResidency: boolean;
}

/** One PNG through the Image API, with the same regional routing as the OpenAI provider. */
export async function generateOpenAIImage(apiKey: string, input: ImageInput, createClient: CreateClient = createOpenAIClient) {
    const { model, prompt, aspectRatio, euResidency } = input;
    const client = createClient(apiKey, { euResidency });
    return client.images.generate({ model, prompt, size: gptImageSize(aspectRatio), output_format: 'png', n: 1 },
        { timeout: 180_000, maxRetries: 0 });
}
