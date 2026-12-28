---
title: Review files on this device
---

# Review files on this device

Use a **Local file picker** to select files without uploading them. The browser can read a PDF,
suggest areas to erase, and save approved copies together. It can also collect files of other types
and package them as a ZIP. These tools run in the web app, without a language model.

## Set up a review screen

1. Place a **Local file picker** (`file_dropzone`) across the screen. Choose **Review PDFs** under
   **After selection**. Set **Recognition language** to the language on the pages.
2. Place a **File queue** (`file_batch_queue`) beside a **PDF redaction editor** (`pdf_redaction_editor`).
   A split of four and eight columns leaves room to inspect the page. The two stack on a phone.
3. Give all three the same **File queue name**, for example `review`. Use a letter first, followed by
   letters, digits or underscores. The default name is `files`. A second name gives you an independent queue.
4. Set **Search terms** to a list or a comma-separated string. For variable terms, bind the value to an
   input. The picker reads these settings when files are added. Turn off **Detect contact details** if
   email, phone and web addresses should stay visible.

Drop files on the picker, add another selection or choose a folder. The queue reads one PDF at a time.
Search by name, filter for scans or failures, and retry one file or all failed files. Cancelling the
remaining work leaves completed reviews in place. A damaged or password-protected PDF gets its own error.

**Check every page.** Text matching can miss a name, suggest a whole text run or find a number you need to
keep. Logos, handwriting and very small or skewed text often require manual work. Automatic recognition
checks pages with no text and pages with a large image. Select **Every page** to check images on mixed
pages too. If recognition fails and the page still renders, mark it by hand.

- In **Regions**, draw a rectangle to add it. Select a mark to remove it. You can also enter coordinates
  as percentages of the page, or mark a result in **Page text**.
- **Copy** shows the erased areas. **Compare** opens with the clean copy fully visible. Move the divider or use the arrow keys to reveal the original. Turn on **Draw mask** to add a mask without leaving Compare. Turn it off to pan by touch.
  Redaction and rectangle annotations are treated as existing covers, including an outline-only
  rectangle. Check the copy before approval to avoid losing content you want to keep.
- **Approve page** advances to the next unchecked page. At least one region in the document and approval
  of every page are required. Edit a copy again to withdraw approval.
- Download one approved copy or use the queue's ZIP button. Its count is the number of approved documents.
  Check the count before sharing. Pending, failed, cancelled and unapproved items are excluded. An export
  error stops the download of the entire archive.

The saved copy is a fresh PDF of page images. The browser overwrites the marked pixels before encoding the
images. Visible page dimensions are preserved. The copy loses selectable text, vector detail at high zoom,
forms, signatures, layers, links, annotations, attachments and source metadata. It uses neutral names such
as `document-001.pdf`. Keep your originals and check the exported result before sharing it.

## Review technical drawings

Enable `drawingDetection` on a picker in review mode to suggest masks using the labels, text direction,
nearby cells and graphics on each page. This setting also works on `batch_process` and
`pdf_detect_regions`. It is off by default. The detector looks for identifying fields, title blocks,
logos and codes. It keeps general drawing numbers visible unless you also enable `hideDrawingNumbers`.
Explicitly labeled customer drawing references are always considered when drawing detection is enabled.

When a name or contact shares a line with a dimension, inspect both sides of the suggested boundary.
If there is no clear gap, you may need to draw a mask. Check logos and codes manually on blurry scans.
Before download, the browser reopens the flattened copy and checks its page count, text, annotations,
covered pixels and readable codes. A failed check blocks export. Review each copy for details that may
still be visible in the image.

If the browser cannot access a file, save it in a local folder and select that copy. If the PDF reader
cannot start, save your work before reloading the app.

## Reuse a layout

**Save manual regions** remembers the rectangles you drew during the current visit. Select a different
page and use **Apply saved regions**. Review the placement again, especially if the page layout changed.

For a rule that survives across visits, bind **Region templates** to an array. This example marks a
rectangle on the first page when that page contains the word “Reference”.

```json
[
  { "page": 1, "anchor": "Reference", "x": 0.62, "y": 0.08, "width": 0.25, "height": 0.05 }
]
```

Coordinates in a binding are fractions from 0 to 1, measured from the top left of the displayed page.
Omit `page` to match every page. Omit `anchor` to apply the area even on a page with no recognized text.
An anchor checks whether literal text is present anywhere on the page. It does not move the rectangle.

## Connect actions and custom controls

Use the same queue name in each [action](./apps-logic.md). For example, configure the picker to
**Collect only** and add a button with **Process file queue** to start review on demand.
A picker set to **Review PDFs** already starts processing when the user selects files.

| Step | Result |
| --- | --- |
| `batch_process` | Read collected PDFs, cancel, resume, retry failures, clear the queue or select by zero-based position. Returns counts. |
| `pdf_ocr` | Read the selected PDF. By default, text stays in the editor. **Share page text with the app** needs a result variable and the person's confirmation. Further actions can then send the text and positions to a server. |
| `pdf_detect_regions` | Run detection on the selected file. Replacing an existing review requires confirmation. Returns suggested positions. |
| `pdf_redact_regions` | With regions, add them for review. Without regions, build the selected approved copy and return a temporary handle. |
| `zip_files` | Create an archive and put the handle in a result variable. A source may be a list of existing Studio file descriptors with a `fileId`. |
| `download_files` | Save a handle, an approved copy or several files in one ZIP. |

For a two-step download, give `zip_files` the result variable `archive` and set the source formula of
`download_files` to `vars.archive`. Both steps must refer to the same queue. A new export, edit or change
in the set of files expires the previous handle. A handle cannot be reused in another visit or as a server
attachment. A list of stored Studio files is read with the current viewer's permissions.

For a custom control, bind its inputs to `ui.files.review.count`, `ui.files.review.pending`,
`ui.files.review.approved` or `ui.files.review.selected` and map its event to a native action. The scope
also includes `ready`, `failed`, `cancelled`, `scans` and `busy`. The selection has an ID, position, stage
and counts. The automatic event and formula data omit names, paths, text and bytes. A custom control
gets no file-system access. Local operations require a browser session and cannot run in the background.

## Collect other types of files

Set **After selection** to **Collect only** and **Accept** to the extensions you need, for example
`.csv,.json,.txt`, or `*` for any type. On the queue, set **ZIP contents** to **Original files**.
When all files are unprocessed the queue offers to download the originals after confirmation.
Originals can contain sensitive data. The ZIP removes folder paths and numbers duplicate names.
See [screen tests](./apps-tests.md#test-a-file-collection) to check a collection.

## Limits and privacy

- The default is 100 files of up to 32 MB each. The maximum is 500 files, 64 MB per file and 100 pages
  per PDF. A page is rendered at up to 300 dpi, limited to about 16 million pixels and 8,192 pixels on
  either side. An exported PDF can contain up to 192 MB of compressed page images. An archive accepts up
  to 256 MB of input. Split large batches if memory is limited.
- The browser loads the recognition engine and the chosen language files from this installation on
  demand. English, Dutch, German, French, and combined Dutch and English are available.
- Opening a new visit or refreshing the app discards the queue. Clearing it also clears the manual
  template and pending exports. Downloaded files remain on the device.
- These components and actions require definition schema version 7 or later. The two drawing
  detection settings require schema version 10.
