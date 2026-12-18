# OneSpace plugins for EuroOffice

The optional editor plugins connect the active workbook (XLSX), document (DOCX) or presentation (PPTX) to the Bee Flow panel. The editor saves changes. Install the plugins on the document server separately from the Nextcloud extension.

## Build for a specific deployment

The source folders contain test settings for port 8081. Build deployment archives with Python 3.10 or newer from the extension directory. Use a new output directory outside the source tree.

```sh
python3 integrations/eurooffice/release.py \
  --origin https://cloud.example.org \
  --origin https://workspace.example.org:8443 \
  --output ../eurooffice-production
cd ../eurooffice-production
sha256sum --check SHA256SUMS
```

Supply the exact HTTPS origins of the **parent OneSpace page** seen by the browser. The document server may use a different address. Omit paths, credentials, query strings, fragments and trailing slashes. International domain names must be in ASCII form. The script accepts hostnames, IPv4 and bracketed IPv6 addresses. It normalises case and omits the default port 443.

Every listed origin can use the same plugins. Only use trusted origins for this installation. The script rejects wildcards, HTTP, localhost and loopback addresses. It does not look up DNS records. Check those separately.

The output includes three archives and a `manifest.json` listing origins, GUIDs, versions and SHA-256 digests. Verify `SHA256SUMS` against a trusted copy from the builder. The same source, origins and build environment produce identical archives, regardless of origin order or duplicates. A new origin list changes the cache path.

## Install on the document server

1. Verify the checksums. Extract the desired archives with a command such as `tar -xzf onespace-excel-*.tar.gz`.
2. Keep the extracted directory names. Put those directories under `sdkjs-plugins`. For containers, mount them read-only in `/var/www/euro-office/documentserver/sdkjs-plugins/`. Keep archives, manifests and checksums outside the web root.
3. Keep the old version outside `sdkjs-plugins` for recovery. Check that `/plugins.json` lists one new `config.json` per installed GUID. Editor assets can remain cached for a year.
4. For each installed plugin, open a disposable file and share it with a private chat. Verify a small change, save and reopen the file.

## What the plugins can do

The connection is tied to the active editor, file and trusted parent origin. Each command checks the document, selection and permissions again. A refusal or uncertain result stops the sequence. Earlier edits remain in place.

- **Excel** works with ranges, sheets, formatting, local summaries, charts and a limited set of workbook formulas. Use range operations for large tables. A fill supports up to 100,000 rows, a lookup or grouping up to 5 million positions and a sequence up to 30 steps including sheet changes. A sample table can add 1–2,000 fictional records plus a header. It starts after the last populated row by default and stops if target cells contain data.
- **Word** works with paragraphs, text runs and simple tables in the document body. Read up to 10,000 blocks per request and resume at the returned position. Formatting covers up to 100 consecutive paragraphs. Tracked changes and protected content may limit available actions.
- **PowerPoint** addresses slides and objects by number. Select an object or name a slide to work with text, formatting, layouts, shapes, tables and charts. Check the layout and chart values after saving.

## Test

From the extension directory run `python3 tests/eurooffice-release.py -v` and `node tests/eurooffice-browser.mjs`. The latter uses a simulated editor, tar and Playwright Chromium. Set `BROWSER=firefox` or `BROWSER=webkit` to test an alternative browser. Run `npm test` for all offline editor and panel checks. After upgrading EuroOffice, check saving and reopening each file type in the actual editor.
