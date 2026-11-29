# ComfyUI workflows

Each `.json` file is a ComfyUI graph in **API format** (in ComfyUI: enable dev mode
options, then *Workflow → Export (API)*). The file name without `.json` is the
`workflowId` the Mac sends.

Values that change per render are placeholders, filled by the render gateway:

| Placeholder | Filled from |
| --- | --- |
| `{{positive_prompt}}`, `{{negative_prompt}}` | `params` in the render request |
| `{{width}}`, `{{height}}`, `{{steps}}`, `{{ip_weight}}` | `params` (numbers stay numbers) |
| `{{seed}}` | `seed` in the request |
| `{{batch_size}}` | number of outputs (1 per prompt in low-VRAM retry mode) |
| `{{output_prefix}}` | the render id, set by the gateway |
| `{{input:reference}}` | the reference image uploaded to ComfyUI for this render |

Rules:

- The `SaveImage` node must use `{{output_prefix}}`. Image *i* of the batch is uploaded as output *i*.
- Both laptops must have byte-identical files. The Mac sends the file's sha256 and the
  gateway refuses a mismatch (`WORKFLOW_HASH_MISMATCH`). After editing a workflow, commit,
  push, and run `infra/windows/deploy.ps1` on the Vivobook.
- `sdxl-text-image` uses only core ComfyUI nodes. `sdxl-ipadapter-image` needs the
  **ComfyUI_IPAdapter_plus** custom nodes; node input names can change between versions
  of that pack, so after installing it, open the workflow in ComfyUI, check it runs, and
  re-export it in API format if ComfyUI reports missing inputs.

Sizes for 6 GB VRAM (RTX 4050): 1024x1024 or 896x1152 at 25 to 30 steps. Resize to the
platform sizes (1080x1080, 1080x1350, 1080x1920) on the Mac afterwards rather than
rendering at those sizes directly.
