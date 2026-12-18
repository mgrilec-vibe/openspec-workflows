---
name: agy-image-generation
description: Generate one new local image with Antigravity (`agy`), with optional file format, exact pixel dimensions, or background transparency. Exclude edits, reference images, analysis, batches, and other providers.
license: MIT
metadata:
  author: openspec-workflows
  version: "1.1"
---

# Generate Images with agy

Use the OMP `agy_generate_image` custom tool to generate one new image through the locally installed `agy` CLI and return a verified image file.

## Preconditions

- Install `agy` and `file` locally. Authenticate `agy`.
- For dimension or transparency checks, make the ImageMagick `magick` command available on `PATH`.
- The OMP custom tool at `.omp/tools/agy_generate_image.ts` is discoverable in the current session. Restart OMP after adding the tool if it was not loaded at session start.
- The requested work is one new image. This workflow does not support edits, reference images, or batches.

## Inputs and output

Pass the visual brief in `prompt`. Use separate fields for output requirements. Omit settings the user did not specify.

| Field | Value |
| --- | --- |
| `format` | `jpeg`, `png`, or `webp`. Use `jpeg` for JPG. |
| `width`, `height` | Exact pixel dimensions. Supply both as positive integers. Keep aspect ratios without exact dimensions in `prompt`. |
| `transparent` | `true` for a transparent background or `false` for fully opaque pixels. If omitted, either is acceptable. |

If `transparent` is `true` and `format` is absent, the tool requests PNG. For transparent JPEG requests, ask the user to choose PNG or WebP before generation.

Example: a transparent 32×32 sprite.

```json
{
  "prompt": "Pixel art of a cyberpunk hacker sitting cross-legged on the floor and typing on a laptop.",
  "format": "png",
  "width": 32,
  "height": 32,
  "transparent": true
}
```

## Procedure

1. Reduce the user's request to a single image brief. Preserve explicit visual constraints; do not invent brand assets, people, text, or reference imagery.
2. Call `agy_generate_image` with the brief and the requested output fields.
3. Open only the verified absolute path from the tool result.
4. Check the subject, composition, readable text, and visible artifacts. For transparency, check that the transparent pixels surround the subject. The tool checks alpha values, not their location.
5. Report the path and the result of the visual check.

## Failure handling

- If the file fails a format, dimension, or transparency check, report the mismatch. Do not deliver the rejected file.
- If the tool returns an error, report that error. Do not fabricate an asset or silently substitute another provider.
- Do not use `agy --output-format json` for this workflow: the observed CLI session returned conversational prose rather than JSON.
- If the requested work needs an edit, reference image, batch, or provider-specific capability, explain that this skill does not support it and use an appropriate workflow instead.

## Trigger checks

Use this skill for requests such as:

- “Generate a square illustration of a mouse eating cheese with agy.”
- “Create a local JPEG hero image through Antigravity CLI.”
- “Make a photorealistic garden portrait using agy and give me the file.”

Do not use it for:

- “Describe this attached image.”
- “Edit this product photo using the supplied reference.”
- “Generate an image through OMP’s configured API provider.”
- “Generate three agy icons.”
