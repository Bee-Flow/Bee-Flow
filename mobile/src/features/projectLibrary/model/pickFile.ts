/**
 * One reference file off the device, through the document picker (Drive,
 * Downloads, any provider). Copied to the cache so the upload can still read
 * it after the picker session ends. Backing out is not an error: null.
 */

import * as DocumentPicker from 'expo-document-picker';

import type { UploadFile } from '@/core/api/xhrUpload';

export async function pickReferenceFile(): Promise<UploadFile | null> {
    const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return null;
    return { uri: asset.uri, name: asset.name || 'file', mimeType: asset.mimeType || 'application/octet-stream', size: asset.size ?? 0 };
}
