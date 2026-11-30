# Changelog

## v0.1.1

- Limit document reads, saves, and rendering to 16 MiB of input and 64 MiB of generated HTML. Reject non-regular files when opening documents.
- Limit local image loading to 64 requests and 32 MiB of image file data per preview.
- Update MD4C to 0.6.0 and apply the KaTeX dependency security update.
- Build portable archives for Linux, macOS, and Windows. CI checks a 20,000,000-byte size limit for each archive.
