# Setting up the ASUS Vivobook (render node)

The Vivobook renders images with ComfyUI Desktop on its RTX 4050. It stores
nothing important: the Mac keeps all data. If the laptop is off, the rest of the
system keeps working and renders simply wait.

## 1. Install the software

Run in PowerShell (winget is built into Windows 11):

```powershell
winget install OpenJS.NodeJS.LTS      # Node 22 or newer
winget install pnpm.pnpm
winget install Git.Git
winget install NSSM.NSSM              # runs the gateway as a Windows service
winget install GrafanaLabs.Alloy      # ships metrics and logs to the Mac
```

Also install:

- The latest **NVIDIA Studio driver** for the RTX 4050.
- **ComfyUI Desktop** from comfy.org. During setup choose the NVIDIA GPU.
- In ComfyUI, open the Manager and install **ComfyUI_IPAdapter_plus**.
- **nvidia_gpu_exporter** (GitHub: utkuozdemir/nvidia_gpu_exporter) as a service on port 9835.

Leave ComfyUI's **listen address at 127.0.0.1** (the default). Only the gateway
talks to it. If you want to design workflows from the Mac's browser, switch it to
0.0.0.0 temporarily (Settings > Server Config), add a firewall rule for the Mac's
IP only, and switch it back afterwards.

## 2. Download the models

Put these in ComfyUI's `models` folder (paths as in `infra/comfy/models.yaml`):

| File | Where to get it |
| --- | --- |
| `checkpoints/sd_xl_base_1.0.safetensors` | stabilityai/stable-diffusion-xl-base-1.0 (Hugging Face) |
| `ipadapter/ip-adapter-plus_sdxl_vit-h.safetensors` | h94/IP-Adapter (Hugging Face) |
| `clip_vision/CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors` | IP-Adapter Plus README links it |
| optional `unet/flux1-schnell-Q4_K_S.gguf` | A FLUX.1 **schnell** GGUF build (Apache 2.0). Never FLUX.1 dev for published work |

Then record their hashes:

```powershell
.\infra\windows\hash-models.ps1 -ModelsDir "C:\Users\<you>\Documents\ComfyUI\models"
```

Compare each hash with the one on the download page, paste them into
`infra/comfy/models.yaml`, commit and push from the Mac (or here), and set
`COMFY_MODELS_DIR` in `apps\comfy-gateway\.env`. From then on the gateway refuses
to render if a model file changes.

## 3. Clone the repo and run the setup script

```powershell
git config --global core.autocrlf false
git clone https://github.com/daspapan/creaters-agent.git C:\kids-agent\repo
cd C:\kids-agent\repo
Set-ExecutionPolicy -Scope Process Bypass
.\infra\windows\setup.ps1 -MacIp 192.168.1.20
```

The first run creates `apps\comfy-gateway\.env` and stops. Paste the Mac's
`COMFY_GATEWAY_TOKEN` into `GATEWAY_TOKEN`, then run the script again. It installs
the gateway as the `KidsComfyGateway` service, opens port 7860 for the Mac only,
and sets the laptop to never sleep on AC power.

## 4. Monitoring agent

Point Grafana Alloy at `infra\windows\config.alloy` (Alloy's service settings, or
replace its default config file) and restart the Alloy service. Within a minute
the Vivobook's metrics show in Grafana on the Mac.

## 5. After every update

```powershell
.\infra\windows\deploy.ps1
```

This pulls, rebuilds the gateway, restarts the service and prints the workflow
hashes. If the Mac reports `WORKFLOW_HASH_MISMATCH`, this is the fix.

## Checklist

- [ ] Plugged in, sleep "never" on AC, lid close "do nothing"
- [ ] Windows Update active hours cover your render times
- [ ] Fixed IP reserved on the router, hostname `vivobook`
- [ ] `Invoke-RestMethod http://localhost:7860/metrics` answers
- [ ] From the Mac, `/healthz` shows `"ok": true` and the RTX 4050
