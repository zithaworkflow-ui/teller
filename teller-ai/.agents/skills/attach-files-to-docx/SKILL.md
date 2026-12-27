---
name: attach-files-to-docx
description: Embeds images or attaches files into Microsoft Word (.docx) documents. Use when inserting charts, screenshots, PDFs, or reference files into a .docx file.
---

# Attach Files to DOCX

## Rules
- **Never** insert raw filenames (for example, `chart.png`) or Markdown image syntax (`![alt](path)`) into `.docx` paragraphs.
- Always resolve the **absolute file path** of both the target `.docx` and the file being attached, especially inside Docker or sandboxed containers.
- Only report an attachment as successful after the script exits successfully or the DOCX package contents are inspected.

## Workflow
1. Verify the source file and target `.docx` exist at their resolved paths.
2. Choose the insertion method:
   - If a Word MCP server is available, call its dedicated image/file insertion tool using the verified container or host path.
   - Otherwise, run `python scripts/attach_to_docx.py --doc <absolute_doc_path> --file <absolute_file_path>`.
3. For image files, the script inserts the image into the document body.
4. For other files, the script stores the source in the DOCX package and adds an attachment relationship.
5. Inspect the resulting `.docx` zip and confirm the file exists under `word/media/` or `word/embeddings/` before finishing.

