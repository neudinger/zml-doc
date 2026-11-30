// Checkpoint sizes are metadata.total_size from the linked safetensors indexes.
const models = [
  {
    "id": "llama",
    "label": "Llama 3.1-8B",
    "weight_bytes": 16060522496,
    "kv_bytes_per_token": 131072,
    "request_state_bytes_per_device": 0,
    "cache_layout": "sharded",
    "max_context_tokens": 131072,
    "page_tokens": 16,
    "note": "BF16 weights and KV cache.",
    "sources": [
      {
        "label": "Checkpoint size",
        "url": "https://huggingface.co/NousResearch/Meta-Llama-3.1-8B/blob/main/model.safetensors.index.json"
      },
      {
        "label": "Configuration",
        "url": "https://huggingface.co/NousResearch/Meta-Llama-3.1-8B/blob/main/config.json"
      }
    ]
  },
  {
    "id": "qwen",
    "label": "Qwen3.8-27B",
    "weight_bytes": 55562855904,
    "kv_bytes_per_token": 65536,
    "request_state_bytes_per_device": 153944064,
    "cache_layout": "sharded",
    "max_context_tokens": 262144,
    "page_tokens": 16,
    "note": "BF16 KV cache; includes FP32 recurrent state and BF16 convolution state.",
    "sources": [
      {
        "label": "Checkpoint size",
        "url": "https://huggingface.co/Qwen/Qwen3.8-27B/blob/main/model.safetensors.index.json"
      },
      {
        "label": "Configuration",
        "url": "https://huggingface.co/Qwen/Qwen3.8-27B/blob/main/config.json"
      }
    ]
  },
  {
    "id": "deepseek",
    "label": "DeepSeek-V4.1-Flash",
    "weight_bytes": 510286023000,
    "kv_bytes_per_token": 890,
    "request_state_bytes_per_device": 5267456,
    "cache_layout": "replicated",
    "max_context_tokens": 1048576,
    "page_tokens": 16,
    "note": "Packed FP4 shared KV and index keys; includes compression and sliding-window state. Requires backend support for this cache layout.",
    "sources": [
      {
        "label": "Checkpoint size",
        "url": "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/main/model.safetensors.index.json"
      },
      {
        "label": "Configuration",
        "url": "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/main/config.json"
      },
      {
        "label": "Cache format",
        "url": "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/blob/main/README.md"
      }
    ],
    "cache": {
      "owner_layers": [
        2,
        8,
        14,
        20
      ],
      "compression_ratios": [
        2,
        2,
        2,
        1
      ],
      "main_latent_dimensions": 512,
      "index_key_dimensions": 128,
      "main_scale_group": 16,
      "index_scale_group": 32,
      "bits_per_value": 4
    }
  }
];

function CalculateCapacity({ model, memory_gb, devices, data_parallel = false, context, gpu_fraction, cache_fraction }) {
  const data_shards = model.id === "deepseek" && data_parallel ? devices : 1;
  const weights_per_device = model.weight_bytes / devices;
  const remaining_bytes = memory_gb * 1e9 * gpu_fraction - weights_per_device;
  const cache_bytes = Math.max(0, remaining_bytes * cache_fraction);
  const cache_shards = model.cache_layout === "sharded" ? devices : 1;
  const page_bytes = model.page_tokens * model.kv_bytes_per_token / cache_shards;
  const pages = Math.floor(cache_bytes / page_bytes);
  const request_pages = Math.ceil(context / model.page_tokens);
  const request_bytes = request_pages * page_bytes + model.request_state_bytes_per_device;
  const capacity = Math.floor(cache_bytes / request_bytes);
  return { tokens: pages * model.page_tokens * data_shards, capacity, users: capacity * data_shards, data_shards, cache_bytes, weights_fit: remaining_bytes > 0 };
}

const widget = document.querySelector("[data-batch-simulator]");
if (widget) {
  const Field = name => widget.querySelector(`[name="${name}"]`);
  const Cell = name => widget.querySelector(`[data-${name}]`);
  const ReadNumber = name => Number(Field(name).value);
  const number_format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
  const FormatGB = bytes => number_format.format(bytes / 1e9);
  const model_fields = ["weights", "kv", "state", "layout"];
  let selected_model;

  function SelectModel() {
    selected_model = models.find(model => model.id === Field("model").value);
    const custom = !selected_model;
    Cell("custom-model").hidden = !custom;
    Cell("model-summary").hidden = custom;
    Cell("model-details").hidden = custom;
    for (const name of model_fields) Field(name).disabled = !custom;
    if (!selected_model) return;
    Field("weights").value = selected_model.weight_bytes / 1e9;
    Field("kv").value = selected_model.kv_bytes_per_token;
    Field("state").value = selected_model.request_state_bytes_per_device / 1e6;
    Field("layout").value = selected_model.cache_layout;
    Cell("model-weights").textContent = `${FormatGB(selected_model.weight_bytes)} GB`;
    Cell("model-kv").textContent = `${number_format.format(selected_model.kv_bytes_per_token)} bytes`;
    Cell("model-layout").textContent = selected_model.cache_layout === "sharded" ? "Sharded" : "Replicated";
    Cell("model-state").textContent = `${number_format.format(selected_model.request_state_bytes_per_device / 1e6)} MB`;
    Cell("model-note").textContent = selected_model.note;
    Cell("model-sources").replaceChildren(...selected_model.sources.map(source => {
      const link = document.createElement("a");
      link.href = source.url;
      link.textContent = source.label;
      return link;
    }));
    for (const option of Field("context").options) {
      option.disabled = Number(option.value) > selected_model.max_context_tokens;
    }
    if (ReadNumber("context") > selected_model.max_context_tokens) {
      Field("context").value = Array.from(Field("context").options).filter(option => !option.disabled).at(-1).value;
    }
  }

  function Update(event) {
    if ((!selected_model && Field("model").value !== "custom") || event?.target.name === "model") {
      SelectModel();
      if (!selected_model) for (const option of Field("context").options) option.disabled = false;
    }
    const supports_data_parallel = selected_model?.id === "deepseek";
    Cell("data-parallel-control").hidden = !supports_data_parallel;
    Field("data-parallel").disabled = !supports_data_parallel;
    const data_parallel = supports_data_parallel && Field("data-parallel").checked;
    Cell("model-layout").hidden = supports_data_parallel;
    const custom_hardware = Field("hardware").value === "custom";
    Cell("custom-hardware").hidden = !custom_hardware;
    Field("memory").disabled = !custom_hardware;
    if (!custom_hardware) Field("memory").value = Field("hardware").value;
    const errors = [];
    for (const input of widget.querySelectorAll("input")) {
      const valid = input.disabled || input.validity.valid;
      input.setAttribute("aria-invalid", String(!valid));
      if (!valid) errors.push(`Check ${input.closest("label").firstChild.textContent.toLowerCase()}.`);
    }
    Cell("error").hidden = !errors.length;
    Cell("error").textContent = errors.join(" ");
    Cell("results").hidden = !!errors.length;
    if (errors.length) return;
    const model = selected_model || {
      weight_bytes: ReadNumber("weights") * 1e9,
      kv_bytes_per_token: ReadNumber("kv"),
      request_state_bytes_per_device: ReadNumber("state") * 1e6,
      cache_layout: Field("layout").value,
      page_tokens: 16,
    };
    const result = CalculateCapacity({
      model, memory_gb: custom_hardware ? ReadNumber("memory") : ReadNumber("hardware"),
      devices: ReadNumber("devices"), data_parallel, context: ReadNumber("context"),
      gpu_fraction: ReadNumber("gpu"), cache_fraction: ReadNumber("cache"),
    });
    Cell("tokens").textContent = number_format.format(result.tokens);
    Cell("capacity").textContent = number_format.format(result.users);
    Cell("cache-gb").textContent = FormatGB(result.cache_bytes);
    const fits = result.weights_fit && result.users > 0;
    Cell("fit").textContent = !result.weights_fit
      ? "Model weights do not fit. Add devices or choose a smaller model."
      : fits ? `${number_format.format(result.users)} simultaneous users · ${number_format.format(result.capacity)} per data shard · ${number_format.format(ReadNumber("context"))} tokens per request.`
        : "No full request fits. Reduce the token limit or add device memory.";
    Cell("command").hidden = !fits;
    const flags = `${data_parallel ? `--data-parallel=${ReadNumber("devices")} ` : ""}--batch-size=${result.capacity} --max-context-len=${ReadNumber("context")} --gpu-memory-fraction=${ReadNumber("gpu")} --cache-memory-fraction=${ReadNumber("cache")}`;
    if (Cell("flags").textContent !== flags) {
      Cell("flags").textContent = flags;
      Cell("flags").dispatchEvent(new Event("codechange", { bubbles: true }));
    }
  }
  widget.hidden = false;
  widget.addEventListener("input", Update);
  Update();
}
