import { modelName as servedModelName } from "./llmd-model-families.js";

const backends = {
  metal: { requirements: "Use an Apple Silicon Mac with macOS Tahoe or later and Homebrew. On M1 and M2, use LLMD 20261112.0 or later." },
  cuda: { shm: "256GB", devices: [], requirements: "Use Linux with Docker, a supported NVIDIA GPU and driver, and NVIDIA Container Toolkit." },
  rocm: { shm: "256GB", devices: ["--device=/dev/kfd", "--device=/dev/dri"], requirements: "Use Linux with Docker, a supported AMD GPU and driver, and access to /dev/kfd and /dev/dri." },
  oneapi: { devices: ["--device=/dev/dri"], requirements: "Use Linux with Docker, a supported Intel GPU and driver, and access to /dev/dri." },
  tpu: {
    hostNetwork: true,
    devices: ["--privileged"],
    requirements: "Use an x86-64 Google TPU VM running Linux with Docker and access to its attached TPUs.",
  },
  furiosa: {
    devices: ["--device=furiosa.ai/npu=npu0", "--device=/dev/dma_heap/system", "--security-opt=seccomp=unconfined"],
    requirements: "Use Linux x86-64 with the Furiosa RNGD driver, Docker with CDI enabled, and /dev/dma_heap/system available on the host.",
  },
};
const lfm3Bf16DockerEvidence = "Tested upstream with BF16 weights. The Docker command is adapted from the published FP8 recipe.";
const presets = [
  { id: "lfm3-fp8-metal", checkpoint: "LiquidAI/LFM3-1.7B-FP8", backend: "metal" },
  { id: "lfm3-fp8-cuda", checkpoint: "LiquidAI/LFM3-1.7B-FP8", backend: "cuda" },
  { id: "lfm3-fp8-rocm", checkpoint: "LiquidAI/LFM3-1.7B-FP8", backend: "rocm" },
  { id: "lfm3-bf16-metal", checkpoint: "LiquidAI/LFM3-1.7B", backend: "metal", evidence: "Benchmarked upstream with this BF16 checkpoint on M3 Max." },
  { id: "lfm3-bf16-cuda", checkpoint: "LiquidAI/LFM3-1.7B", backend: "cuda", evidence: lfm3Bf16DockerEvidence },
  { id: "lfm3-bf16-rocm", checkpoint: "LiquidAI/LFM3-1.7B", backend: "rocm", evidence: lfm3Bf16DockerEvidence },
  { id: "lfm3-oneapi", checkpoint: "LiquidAI/LFM3-1.7B", backend: "oneapi" },
  { id: "lfm3-tpu", checkpoint: "LiquidAI/LFM3-1.7B", backend: "tpu" },
  { id: "lfm3-furiosa", checkpoint: "LiquidAI/LFM3-1.7B", backend: "furiosa", evidence: "Tested upstream on Furiosa. Docker recipe pending hardware validation." },
  { id: "qwen3-8-27b-fp8-metal", checkpoint: "Qwen/Qwen3.8-27B-FP8", backend: "metal" },
  { id: "qwen3-8-27b-cuda", checkpoint: "Qwen/Qwen3.8-27B", backend: "cuda", drafter: "tencent/Qwen3.8-27B-DSpine-b16" },
  { id: "qwen3-8-27b-rocm", checkpoint: "Qwen/Qwen3.8-27B", backend: "rocm", drafter: "tencent/Qwen3.8-27B-DSpine-b16" },
  { id: "qwen3-8-27b-oneapi", checkpoint: "Qwen/Qwen3.8-27B", backend: "oneapi" },
  { id: "qwen3-8-27b-tpu", checkpoint: "Qwen/Qwen3.8-27B", backend: "tpu" },
  { id: "qwen3-8-27b-nvfp4-metal", checkpoint: "nvidia/Qwen3.8-27B-NVFP4", backend: "metal" },
  { id: "qwen3-8-flash-next-cuda", checkpoint: "Qwen/Qwen3.8-Flash-Next", backend: "cuda" },
  { id: "qwen3-8-flash-next-rocm", checkpoint: "Qwen/Qwen3.8-Flash-Next", backend: "rocm" },
  { id: "deepseek-v4-1-flash-cuda", checkpoint: "deepseek-ai/DeepSeek-V4.1-Flash", backend: "cuda" },
  { id: "deepseek-v4-1-flash-rocm", checkpoint: "deepseek-ai/DeepSeek-V4.1-Flash", backend: "rocm" },
  { id: "mistral-large-4-cuda", checkpoint: "mistralai/Mistral-Large-4-1T-A52B", backend: "cuda", shm: "32GB" },
];
const gemmaPreset = { id: "gemma-4-31b-it-cuda", checkpoint: "google/gemma-4-31B-it", backend: "cuda", evidence: "Local model example for NVIDIA CUDA." };
const homePrefix = "${HOME}";
const continuation = " \\" + "\n";

function shellQuote(value) {
  if (/^[A-Za-z0-9_./:=@-]+$/.test(value)) return value;
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function homePath(directory) {
  const suffix = directory.slice(homePrefix.length).replace(/["\\$`]/g, "\\$&");
  return '"' + homePrefix + suffix + '"';
}

function directoryError(directory) {
  const prefix = homePrefix + "/";
  if (!directory.startsWith(prefix)) {
    return "Start the path with ${HOME}/, for example ${HOME}/models/org/model.";
  }
  if (/[\r\n\u0000]|\p{White_Space}$/u.test(directory)) {
    return "Remove line breaks, null characters, or whitespace at the end of the path.";
  }
  const parts = directory.slice(prefix.length).split("/");
  if (parts.includes("..")) {
    return "Remove the .. path component and use a subdirectory of ${HOME}.";
  }
  if (!parts.some(part => part && part !== ".")) {
    return "Add a subdirectory after ${HOME}/, such as models/org/model.";
  }
  return "";
}

function normalizeDirectory(directory) {
  return directory.split("/").filter(part => part && part !== ".").join("/");
}

function downloadCommand({ checkpoint, directory }) {
  return [
    "uvx --from huggingface_hub hf download " + shellQuote(checkpoint),
    "  --local-dir " + homePath(directory),
  ].join(continuation);
}

function apiUrl(endpoint, route) {
  return shellQuote("http://" + endpoint + "/v1/" + route);
}

function modelArguments(model, drafter) {
  const args = ["  --model=" + model];
  if (drafter) args.push("  --speculative-drafter-model=" + drafter);
  return args;
}

function nativeLaunchCommand(settings) {
  const { checkpoint, directory, drafter, drafterDirectory, port } = settings;
  const model = directory ? homePath(directory) : shellQuote("hf://" + checkpoint);
  const draft = drafterDirectory ? homePath(drafterDirectory) : drafterArgument(drafter);
  return ["llmd --listen=127.0.0.1:" + port, ...modelArguments(model, draft)].join(continuation);
}

function drafterArgument(drafter) {
  return drafter && (["native", "none"].includes(drafter) ? drafter : shellQuote("hf://" + drafter));
}

function dockerLaunchCommand(settings, image, backendOptions, shm) {
  const { backend, checkpoint, directory, drafter, drafterDirectory, port } = settings;
  const model = directory ? "/models/" + servedModelName(checkpoint) : "hf://" + checkpoint;
  const mounts = [];
  if (directory) mounts.push({ name: "model", directory, target: model });
  if (drafterDirectory) mounts.push({ name: "drafter", directory: drafterDirectory, target: "/drafter" });

  const lines = ["docker run --pull=always --rm --name llmd"];
  if (backendOptions.hostNetwork) lines.push("  --net=host");
  else lines.push("  -p 127.0.0.1:" + port + ":8000");
  lines.push(...backendOptions.devices.map(flag => "  " + flag));
  if (backend === "cuda") lines.push("  --gpus=all");
  if (shm) lines.push("  --shm-size=" + shm);
  // Docker expects CSV, including quotes around the entire source field.
  for (const { name, target } of mounts) {
    lines.push('  --mount "type=bind,\\"source=${' + name + '_src}\\",target=' + target + ',readonly"');
  }
  const listener = backendOptions.hostNetwork ? "127.0.0.1:" + port : "0.0.0.0:8000";
  const draft = drafterDirectory ? "/drafter" : drafterArgument(drafter);
  lines.push("  " + image, "  --listen=" + listener, ...modelArguments(shellQuote(model), draft));
  const command = lines.join(continuation);
  if (!mounts.length) return command;

  const setup = mounts.map(({ name, directory }) =>
    "  " + name + "_src=$(printf '%s' " + homePath(directory) + " | sed 's/\"/\"\"/g') || exit 1"
  );
  return ["(", ...setup, command.replace(/^/gm, "  "), ")"].join("\n");
}

export function launchCommand(settings) {
  if (!settings.drafter && settings.hasDrafters) settings = { ...settings, drafter: "none" };
  if (settings.backend === "metal") return "brew install zml/zml/llmd\n" + nativeLaunchCommand(settings);
  const options = backends[settings.backend];
  const preset = presets.find(item => item.checkpoint === settings.checkpoint && item.backend === settings.backend);
  return dockerLaunchCommand(settings, "zmlai/llmd:" + settings.backend, options, preset?.shm ?? options.shm);
}

export { backends, presets, gemmaPreset, homePrefix, continuation, directoryError, normalizeDirectory, downloadCommand, apiUrl, shellQuote };
