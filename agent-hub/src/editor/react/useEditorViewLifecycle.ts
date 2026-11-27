import { useCallback, useEffect } from 'react';
import { errorMessage, errorName } from '../../utils/caughtError';
import type { BeeEditorProps, EditorShared } from './beeEditorTypes';
import { contentToDoc } from './contentPipeline';
import { chainOf } from './beeEditorHelpers';
import { isSafeImageSrc, uploadNotebookImage } from './imageUpload';
import type { EditorSync } from './useEditorSync';

type ImageUploader = (file: File) => Promise<{ src?: unknown; alt?: string } | null>;

/** A failed upload, logged without its message; the notice stays until it is dismissed or the next picture goes in (a timed one was gone before it was read). */
function uploadErrorKind(err: unknown): 'too_large' | 'failed' {
  console.error('[BeeEditor] image upload failed', errorName(err) || 'Error');
  return errorMessage(err) === 'image_too_large' ? 'too_large' : 'failed';
}

/** The caller's uploader, else the notebook's endpoint; null when neither can take the picture. */
function pickUploader(own: ImageUploader | null | undefined, notebookId: string | null | undefined): ImageUploader | null {
  if (own) return own;
  return notebookId ? (f: File) => uploadNotebookImage(notebookId, f) : null;
}

/**
 * Applying external content changes, the placeholder and image upload: the
 * hooks of BeeEditor that follow its mount effect (mountEditorView), in the
 * order the body always declared them.
 */
export default function useEditorViewLifecycle(s: EditorShared, props: BeeEditorProps, sync: EditorSync) {
  const { content, placeholder } = props;
  const { t, hostRef, viewRef, saveTimer: saveTimerRef, lastHtmlRef, notebookIdRef, setUploadError, onUploadImageRef } = s;
  const { collab, effectiveEditable, refreshChrome } = sync;

  /* external content changes (e.g. switching notebooks) */
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    // While co-editing, the shared document is the content; the prop is only
    // the starting point shown until the session has synced.
    if (collab.bound) return;
    if (typeof content === 'string' && content !== lastHtmlRef.current) {
      // External content swap: cancel any save still pending for the old content.
      if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
      view.setDoc(contentToDoc(content), { emitUpdate: false });
      refreshChrome();
      // Compare future props against the raw incoming string so an identical
      // content prop on a later render doesn't re-apply (refreshChrome set this
      // to the re-serialized HTML, which may differ from `content`).
      lastHtmlRef.current = content;
    }
  }, [content, refreshChrome, collab.bound, viewRef, lastHtmlRef, saveTimerRef]);

  useEffect(() => { viewRef.current?.setEditable(effectiveEditable); }, [effectiveEditable, s.viewInst, viewRef]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // One call, one order of precedence: an explicit prop wins, otherwise the
    // dictionary, otherwise this English sentence. The two-step version used
    // the forbidden `t(key)`-and-judge-the-result form and, worse, its last
    // resort was Dutch — an English UI with an unloaded catalogue greeted the
    // user with "Begin met schrijven…".
    const fallback = placeholder || t('notebooks.placeholder', 'Start writing… Type $formula$ for math, :emoji: for emoji, or use the toolbar.');
    host.style.setProperty('--bf-placeholder', `"${fallback.replace(/"/g, '\\"')}"`);
  }, [hostRef, placeholder, t]);

  /* image upload: the caller's uploader (onUploadImage), else the notebook's endpoint */
  const uploadImage = useCallback(async (file: File) => {
    if (!file || !/^image\//.test(file.type)) return;
    const upload = pickUploader(onUploadImageRef.current, notebookIdRef.current);
    if (!upload) return;
    try {
      const result = await upload(file);
      if (result === null) return;
      if (!isSafeImageSrc(result?.src)) { setUploadError('failed'); return; }
      setUploadError(false);
      const view = viewRef.current;
      if (view) chainOf(view).focus().setImage({ src: String(result?.src), alt: result?.alt || file.name }).run();
    } catch (err) {
      setUploadError(uploadErrorKind(err));
    }
  }, [notebookIdRef, onUploadImageRef, setUploadError, viewRef]);

  return { uploadImage };
}
