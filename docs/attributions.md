# Attributions and third-party materials

The source tree is licensed under the [MIT License](../LICENSE). This license does not change the separate terms for downloaded book text, catalogs, font files, models, or third-party packages.

## Data and models

- **PG-19** book files and metadata are acquired at run time from the [Google DeepMind PG-19 repository](https://github.com/google-deepmind/pg19) and its linked storage bucket. See [dataset provenance](dataset.md). Rights in underlying books vary by work and jurisdiction; the repository's source license is not a rights determination for those texts.
- **Project Gutenberg** catalog data may be imported for metadata enrichment. See its [offline catalog terms](https://www.gutenberg.org/ebooks/offline_catalogs.html) and the provenance notes in [metadata](metadata.md).
- Optional embedding defaults are [E5 small v2](https://huggingface.co/intfloat/e5-small-v2) (MIT) and [MS Marco MiniLM L6 v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) (Apache 2.0). Model weights are downloaded separately at run time; they are not committed here. See [semantic retrieval](semantic-retrieval.md).

## Interface assets

The interface packages these typefaces under their respective package licenses:

| Package | Typeface | License in package |
| --- | --- | --- |
| `@fontsource-variable/inter` | Inter | SIL Open Font License 1.1 |
| `@fontsource-variable/source-serif-4` | Source Serif 4 | SIL Open Font License 1.1 |
| `@fontsource/ibm-plex-mono` | IBM Plex Mono | SIL Open Font License 1.1 |
| `@fontsource/instrument-serif` | Instrument Serif | SIL Open Font License 1.1 |
| `lucide-react` | Lucide icons | ISC |

The package licenses and notices are included in the installed packages. Keep those notices when redistributing built assets.

## Software dependencies

The JavaScript, Rust, Go, and Python dependency declarations and lockfiles identify the software used to build this project. Review the license and security notices distributed with each dependency before making a redistribution decision. CI runs an OSV dependency scan against the repository manifests and lockfiles.
