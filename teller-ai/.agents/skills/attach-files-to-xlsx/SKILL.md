---
name: attach-files-to-xlsx
description: Embeds images or attaches reference files into Microsoft Excel (.xlsx) workbooks.
---

# Attach Files to XLSX

## Rules
- Always resolve absolute paths for the target `.xlsx` and source file.
- Never insert raw filenames or Markdown image syntax into worksheet cells.
- Verify the workbook ZIP package before reporting success.

## Workflow
1. Confirm that both the workbook and source exist and are readable.
2. For images, use an Excel MCP image tool if available or run:
   `python scripts/attach_to_xlsx.py --xlsx <absolute_xlsx_path> --file <absolute_image_path>`
3. For a generic reference file, the script stores the file under `xl/embeddings/`.
4. Confirm exit code `0` and inspect the XLSX ZIP for `xl/media/` or `xl/embeddings/`.

