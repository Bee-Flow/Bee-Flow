/** What the in-process builders pass to the blank file's version writer. */
export interface BuiltBlankOfficeFile {
    buffer: Buffer;
    filename: string;
    summary?: string;
    warnings?: string[];
}

export type BlankDelivery = (built: BuiltBlankOfficeFile) => Promise<Record<string, unknown>>;
