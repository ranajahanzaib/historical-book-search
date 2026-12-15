# Passage citations

Open **Citation details** from a search result to inspect the source passage, select a format and copy the citation. The reader also offers citation details when opened from a result. Supported formats are plain text, Markdown, BibTeX, RIS, CSL-JSON, APA, MLA and Chicago.

Citations identify the indexed passage and its source character range. Positions are zero-based Unicode code points with an exclusive end, measured in the downloaded UTF-8 text with original line endings preserved. Paragraph numbers count blank-line-separated blocks from the beginning of the source. They do not identify printed pages or chapters.

## Versioned links

A citation permalink includes the corpus generation, the SHA-256 checksum of the source file and a reference hash covering the segmentation version, passage ID, offsets and normalized indexed text. The resolver checks the recorded source checksum and compares indexed text with the source at the recorded offsets. A changed generation, source or passage produces an explanatory error. Previous corpus generations are not retained by the importer.

The source link points to the recorded PG-19 object generation. Book titles and dates come from PG-19 metadata. Author fields are included only when supplied as structured metadata. The citation formatter uses the PG-19 book records. Optional catalog enrichment is available in the separate [metadata store](metadata.md). Missing dates remain unknown. Bibliographic styles use the available fields and include the passage locator and permalink.

## Verification

After importing a corpus, verify all indexed passages with:

```bash
make verify-citations
```

To verify one passage:

```bash
python3 scripts/verify_citations.py --id train-10476-00000
```

To inspect the resolver output:

```bash
python3 scripts/citations.py train-10476-00000
```

The API is available at `/api/citations/[id]`. Supply all three version parameters from a permalink to resolve a saved citation. An unversioned request discovers the current reference. Set `FOLIO_PUBLIC_ORIGIN` to the public HTTP or HTTPS origin when running behind a proxy so copied links use the public address.
