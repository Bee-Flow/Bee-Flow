/**
 * What kind of container a file is, from its first bytes, before any parser sees it.
 *
 * An Office package is a zip. A password-protected Office file is not: Office
 * writes it as a Compound File Binary (CFB) container holding the streams
 * "EncryptionInfo" and "EncryptedPackage". The old binary formats (.doc, .xls,
 * .ppt) are CFB containers too, without those streams. The stream names are
 * found as their UTF-16LE spelling in the container's directory; nothing in the
 * container is parsed or decrypted.
 */
import { officeError } from './errors.mts';

export type ContainerKind = 'zip' | 'cfb-encrypted' | 'cfb' | 'unknown';

const CFB_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b]);
const ENCRYPTION_STREAMS = ['EncryptedPackage', 'EncryptionInfo'].map((name) => Buffer.from(name, 'utf16le'));

export function sniffContainer(buffer: Buffer): ContainerKind {
    if (buffer.length >= CFB_MAGIC.length && buffer.subarray(0, CFB_MAGIC.length).equals(CFB_MAGIC)) {
        return ENCRYPTION_STREAMS.some((needle) => buffer.includes(needle)) ? 'cfb-encrypted' : 'cfb';
    }
    if (buffer.length >= ZIP_MAGIC.length && buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) return 'zip';
    return 'unknown';
}

/**
 * Throws 'encrypted' for a password-protected Office file and 'legacy_format' for
 * another CFB container. Anything else is left to the zip reader.
 */
export function assertNotCompoundFile(buffer: Buffer): void {
    const kind = sniffContainer(buffer);
    if (kind === 'cfb-encrypted') throw officeError('encrypted');
    if (kind === 'cfb') throw officeError('legacy_format');
}
