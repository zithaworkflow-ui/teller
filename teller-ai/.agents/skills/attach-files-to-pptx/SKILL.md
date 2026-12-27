---
name: attach-files-to-pptx
description: Embeds images or reference files into Microsoft PowerPoint (.pptx) presentations.
---

# Attach Files to PPTX

## Rules
- Always resolve absolute paths for the target `.pptx` and source file.
- Never insert raw filenames or Markdown image syntax into presentation text.
- Verify the PPTX ZIP package before reporting success.

## Workflow
1. Confirm that both the presentation and source exist and are readable.
2. For images, use the PowerPoint MCP `manage_image` tool or run:
   `python scripts/attach_to_pptx.py --ppt <absolute_pptx_path> --file <absolute_image_path>`
3. For a generic reference file, use the same script. It stores the file under `ppt/embeddings/` and verifies the package entry.
4. Confirm the output exits with `0` and inspect the PPTX ZIP for `ppt/media/` or `ppt/embeddings/`.

