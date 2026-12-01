/** The standard sizes accepted by GPT Image on both OpenAI and Azure. */
export function gptImageSize(aspectRatio: string | null | undefined): '1024x1024' | '1536x1024' | '1024x1536' {
    const [width, height] = (aspectRatio ?? '').split(':').map(Number);
    if (!(width > 0) || !(height > 0) || width === height) return '1024x1024';
    return width > height ? '1536x1024' : '1024x1536';
}
