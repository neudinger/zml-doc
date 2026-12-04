import { compareCheckpoints, compareNames, modelFamily, modelName as servedModelName } from "./llmd-model-families.js";

import { backends, presets, gemmaPreset, homePrefix, continuation, directoryError, normalizeDirectory, downloadCommand, apiUrl, shellQuote, launchCommand } from "./llmd-launch-commands.js";

function setupModelPicker(select) {
  const picker = select.parentElement;
  const input = picker.querySelector('[role="combobox"]');
  const toggle = picker.querySelector("button");
  const panel = picker.querySelector(".llmd-model-panel");
  const list = picker.querySelector('[role="listbox"]');
  const noResults = picker.querySelector('[role="status"]');
  let nextId = 0;
  const groups = [...select.children].map(optgroup => {
    const group = document.createElement("div");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", optgroup.label);
    const label = document.createElement("div");
    label.className = "llmd-model-family";
    label.setAttribute("aria-hidden", "true");
    label.textContent = optgroup.label;
    group.append(label);
    const models = [...optgroup.children].map(option => {
      const item = document.createElement("div");
      item.id = list.id + "-" + nextId++;
      item.setAttribute("role", "option");
      item.textContent = option.value;
      item.addEventListener("click", () => choose(option.value));
      group.append(item);
      return { item, value: option.value, search: (optgroup.label + " " + option.value).toLowerCase() };
    });
    list.append(group);
    return { group, models };
  });
  let matches = [];
  let active;

  function setActive(model) {
    active?.item.removeAttribute("data-active");
    active = model;
    if (model) {
      model.item.setAttribute("data-active", "");
      input.setAttribute("aria-activedescendant", model.item.id);
      model.item.scrollIntoView({ block: "nearest" });
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function setExpanded(expanded) {
    input.setAttribute("aria-expanded", expanded);
    toggle.setAttribute("aria-expanded", expanded);
    panel.hidden = !expanded;
    setActive();
  }

  function filter(query) {
    const words = query.toLowerCase().trim().split(/\s+/);
    matches = [];
    for (const { group, models } of groups) {
      let groupHasMatches = false;
      for (const model of models) {
        model.item.hidden = !words.every(word => model.search.includes(word));
        model.item.setAttribute("aria-selected", model.value === select.value);
        if (model.item.hidden) continue;
        groupHasMatches = true;
        matches.push(model);
      }
      group.hidden = !groupHasMatches;
    }
    noResults.hidden = matches.length > 0;
    setExpanded(true);
    panel.scrollTop = 0;
  }

  function close() {
    input.value = select.value;
    setExpanded(false);
  }

  function choose(value) {
    if (select.value !== value) {
      select.value = value;
      select.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.focus();
    close();
  }

  input.addEventListener("focus", () => input.select());
  input.addEventListener("click", () => {
    if (!panel.hidden) return;
    filter("");
    input.select();
  });
  input.addEventListener("input", event => {
    event.stopPropagation();
    filter(input.value);
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (panel.hidden) filter("");
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const currentIndex = active ? matches.indexOf(active) : direction === 1 ? -1 : matches.length;
      const index = currentIndex + direction;
      setActive(matches[Math.max(0, Math.min(index, matches.length - 1))]);
    } else if (event.key === "Enter" && !panel.hidden) {
      event.preventDefault();
      const model = active ?? matches.find(match => match.value.toLowerCase() === input.value.trim().toLowerCase())
        ?? (matches.length === 1 ? matches[0] : undefined);
      if (model) choose(model.value);
    } else if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      close();
      input.select();
    }
  });

  toggle.addEventListener("click", () => {
    input.focus();
    if (panel.hidden) {
      filter("");
      input.select();
    } else {
      close();
    }
  });
  picker.addEventListener("mousedown", event => {
    if (event.button === 0 && event.target.closest('button, [role="option"]')) event.preventDefault();
  });
  picker.addEventListener("focusout", event => {
    if (!picker.contains(event.relatedTarget)) close();
  });
  document.addEventListener("pointerdown", event => {
    if (!panel.hidden && !picker.contains(event.target)) close();
  });
  close();
  return close;
}

(() => {
  function chatCommand(model, endpoint) {
    const payload = JSON.stringify({
      model,
      messages: [{ role: "user", content: "Reply with one short greeting." }],
    }, null, 2);
    return [
      "curl -fsS " + apiUrl(endpoint, "chat/completions"),
      "  -H 'Content-Type: application/json'",
      "  -d " + shellQuote(payload.replaceAll("\n", "\n  ")),
    ].join(continuation);
  }

  function updateCode(code, value) {
    const copy = code.parentElement?.parentElement?.querySelector(".code-copy");
    if (copy) copy.disabled = !value;
    const shell = code.closest(".command-shell");
    if (shell) shell.hidden = !value;
    if (code.textContent === value) return;
    code.textContent = value;
    code.dispatchEvent(new Event("codechange", { bubbles: true }));
  }

  for (const root of document.querySelectorAll(".llmd-launch")) {
    const form = root.querySelector("form");
    form.querySelector('[aria-labelledby="choose-platform"]').after(
      root.previousElementSibling,
    );
    const part = name => root.querySelector(`[data-${name}], #llmd-${name}, #${name}`);
    const field = name => form.elements.namedItem(name);
    const codeBlocks = [...root.querySelectorAll(".command-shell[data-command] code, #chat-command code")];
    for (const code of codeBlocks) {
      const shell = code.closest(".command-shell");
      code.dataset.command = shell.dataset.command ?? shell.id.replace(/-command$/, "");
      if (shell.dataset.copyLabel) code.dataset.copyLabel = shell.dataset.copyLabel;
    }
    const checkpointField = field("checkpoint");
    const backendField = field("backend");
    const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent;
    // iPadOS can report a Mac platform, but cannot run the native Metal build.
    const macOS = /mac/i.test(platform) && !(navigator.maxTouchPoints > 1);
    backendField.value = macOS ? "metal" : "cuda";
    const drafterField = field("drafter");
    const sourceField = field("source");
    const directoryField = field("directory");
    const drafterDirectoryField = field("drafterDirectory");
    const portField = field("port");
    const families = new Map();
    function addModel({ family, checkpoint }) {
      const parent = modelFamily(family);
      if (!families.has(parent)) families.set(parent, new Set());
      families.get(parent).add(checkpoint);
    }
    const requestTypes = [
      { key: "decision" },
      { key: "embeddings", route: "embeddings" },
    ];
    for (const type of requestTypes) {
      type.example = root.querySelector(`code[data-command="${type.key}"]`)?.textContent;
      type.checkpoints = new Set();
    }
    const routineModes = new Map();
    const pairings = new Map();
    for (const row of document.querySelectorAll("[data-llmd-models] [data-checkpoint]")) {
      addModel(row.dataset);
      if (row.dataset.capability === "chat") {
        const drafters = [...row.querySelectorAll("[data-drafter]")].map(item => item.dataset.drafter);
        const external = drafters.filter(id => id !== "native");
        pairings.set(row.dataset.checkpoint, external);
        routineModes.set(row.dataset.checkpoint, [
          { mode: "standard" },
          ...(drafters.includes("native") ? [{ mode: "native" }] : []),
          ...external.map(drafter => ({ mode: "external", drafter })),
        ]);
      }
      for (const type of requestTypes) {
        if (row.dataset.capability === type.key) type.checkpoints.add(row.dataset.checkpoint);
      }
    }
    let checkpoint = checkpointField.value;
    checkpointField.replaceChildren(...[...families.keys()].sort(compareNames).map(family => {
      const group = document.createElement("optgroup");
      group.label = family;
      for (const id of [...families.get(family)].sort(compareCheckpoints)) group.append(new Option(id, id, id === checkpoint));
      return group;
    }));
    checkpointField.value = checkpoint;
    const syncModelPicker = setupModelPicker(checkpointField);
    let previousDrafter = "";
    let legacyPreset = null;
    let invalidLink = false;

    function show(name, visible) {
      const element = part(name);
      if (element) element.hidden = !visible;
    }

    function setText(name, value) {
      for (const element of root.querySelectorAll(`[data-${name}], #llmd-${name}, #${name}`)) {
        if (element.textContent !== value) element.textContent = value;
      }
    }

    function updateCheckpointDirectory() {
      if (checkpointField.value === checkpoint) return;
      checkpoint = checkpointField.value;
      directoryField.value = homePrefix + "/models/" + checkpoint;
    }

    function refreshDrafters(preferred) {
      const checkpoint = checkpointField.value;
      const modes = routineModes.get(checkpoint) ?? [];
      const native = modes.some(option => option.mode === "native");
      const recommended = modes.find(option => option.mode === "external")?.drafter;
      const external = new Set(pairings.get(checkpoint));
      if (recommended) external.add(recommended);
      const options = [new Option("No drafter", "")];
      if (native) options.push(new Option("Built-in drafter (included with model)", "native"));
      for (const id of external) options.push(new Option(id, id));
      // An external link can request the recommended drafter without naming it.
      const selected = preferred === null
        ? recommended ?? external.values().next().value
        : preferred ?? (native ? "native" : "");
      drafterField.replaceChildren(...options);
      drafterField.disabled = options.length === 1;
      drafterField.value = options.some(option => option.value === selected) ? selected : "";
    }

    function selectLaunch(preset, drafter) {
      invalidLink = false;
      backendField.value = preset.backend;
      checkpointField.value = preset.checkpoint;
      refreshDrafters(drafter);
      updateCheckpointDirectory();
    }

    function applyPreset(id) {
      const gemma = id === gemmaPreset.id || id === "gemma-cuda";
      const useDspine = typeof id === "string" && id.endsWith("-dspine");
      const presetId = useDspine ? id.slice(0, -"-dspine".length) : id;
      const preset = gemma ? gemmaPreset : presets.find(item => item.id === presetId);
      if (!preset || (useDspine && !preset.drafter)) return false;
      legacyPreset = preset;
      if (gemma) sourceField.value = "download";
      selectLaunch(preset, useDspine ? preset.drafter : undefined);
      return true;
    }

    function applyQuery() {
      const query = new URLSearchParams(window.location.search);
      const checkpoint = query.get("model") ?? query.get("checkpoint");
      const backend = query.get("backend");
      const decoding = query.get("decoding");
      const drafter = query.get("drafter");
      const knownMode = routineModes.get(checkpoint)?.some(option => option.mode === decoding)
        || (pairings.has(checkpoint) && (decoding === "external" || decoding === "standard"))
        || (decoding === "standard" && requestTypes.some(type => type.checkpoints.has(checkpoint)));
      if (Object.hasOwn(backends, backend) && knownMode) {
        legacyPreset = null;
        const preferred = decoding === "external" ? drafter : decoding === "native" ? "native" : "";
        selectLaunch({ checkpoint, backend }, preferred);
        invalidLink = drafter !== null && (decoding !== "external" || drafterField.value !== drafter);
      } else if (drafter !== null) {
        invalidLink = true;
      } else {
        applyPreset(query.get("recipe"));
      }
    }

    function applyFragment(fragment) {
      if (fragment === "download-checkpoint") sourceField.value = "download";
      if (fragment === "download-drafter") {
        const externalDrafter = [...drafterField.options].find(option => option.value && option.value !== "native");
        if (externalDrafter) {
          if (!drafterField.value || drafterField.value === "native") drafterField.value = externalDrafter.value;
          sourceField.value = "download";
        }
      }
      if (fragment === "send-an-embeddings-request") {
        const embeddings = requestTypes.find(type => type.key === "embeddings");
        if (!embeddings.checkpoints.has(checkpointField.value) && embeddings.checkpoints.size) {
          legacyPreset = null;
          selectLaunch({ checkpoint: embeddings.checkpoints.values().next().value, backend: backendField.value }, "");
        }
      }
      if (fragment === "before-you-start" && backendField.value === "furiosa") part("furiosa-requirements").open = true;
    }

    function render() {
      const backend = backendField.value;
      const backendOptions = backends[backend];
      const native = backend === "metal";
      const checkpoint = checkpointField.value;
      const preset = presets.find(item => item.checkpoint === checkpoint && item.backend === backend);
      const source = sourceField.value;
      const requestType = routineModes.has(checkpoint) ? "chat"
        : requestTypes.find(type => type.checkpoints.has(checkpoint))?.key ?? "chat";
      const drafter = drafterField.value;
      const external = Boolean(drafter) && drafter !== "native";
      if (drafter !== previousDrafter) {
        drafterDirectoryField.value = external ? homePrefix + "/models/" + drafter : "";
        previousDrafter = drafter;
      }
      const local = source !== "hub";
      const localDrafter = local && external;
      const directory = local ? normalizeDirectory(directoryField.value) : "";
      const drafterDirectory = localDrafter ? normalizeDirectory(drafterDirectoryField.value) : "";
      const download = source === "download";
      const port = Number(portField.value);
      const validPort = /^\d+$/.test(portField.value) && port >= 1 && port <= 65535;
      const endpoint = validPort ? "127.0.0.1:" + port : "";
      const errors = {
        directory: local ? directoryError(directoryField.value) : "",
        drafterDirectory: localDrafter ? directoryError(drafterDirectoryField.value) : "",
        port: validPort ? "" : "Enter a whole number from 1 to 65535.",
      };
      if (download && localDrafter && !errors.directory && !errors.drafterDirectory && directory === drafterDirectory) {
        errors.drafterDirectory = "Use a different directory for the drafter weights.";
      }
      for (const [name, error] of Object.entries(errors)) {
        const input = field(name);
        if (error) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
        const message = root.querySelector(`[data-field-error="${name}"]`);
        if (message.textContent !== error) message.textContent = error;
      }
      const settings = { backend, checkpoint, directory, drafter, drafterDirectory, port, hasDrafters: drafterField.options.length > 1 };
      const modelId = native && directory ? servedModelName(directory) : servedModelName(checkpoint);
      const hasErrors = invalidLink || Object.values(errors).some(Boolean);
      const commands = {
        download: download && !errors.directory ? downloadCommand(settings) : "",
        "drafter-download": download && external && !errors.drafterDirectory
          ? downloadCommand({ checkpoint: drafter, directory: drafterDirectory }) : "",
        launch: hasErrors ? "" : launchCommand(settings),
        models: endpoint ? "curl -fsS " + apiUrl(endpoint, "models") : "",
        chat: requestType === "chat" && endpoint && !errors.directory ? chatCommand(modelId, endpoint) : "",
      };

      for (const type of requestTypes) {
        const selected = requestType === type.key;
        commands[type.key] = selected && endpoint && type.example
          ? type.example.replace("http://127.0.0.1:8000/v1/" + type.route, apiUrl(endpoint, type.route)) : "";
        show(type.key + "-request", selected);
      }

      show("drafter-control", drafterField.options.length > 1);
      show("link-error", invalidLink);
      show("error", hasErrors);
      show("download-weights", Boolean(commands.download || commands["drafter-download"]));
      show("local", local);
      show("local-drafter", localDrafter);
      show("gated-access", source !== "local");
      root.dataset.backend = backend;
      show("furiosa-requirements", backend === "furiosa");
      show("tpu-requirements", backend === "tpu");
      show("chat-request", requestType === "chat");
      show("launch-response", requestType !== "decision");

      const sourceHints = {
        hub: "Stream weights from Hugging Face on startup",
        download: "Download weights before startup",
        local: "Use weights already on this machine.",
      };
      setText("source-hint", sourceHints[source]);
      setText("requirements", backendOptions.requirements);
      setText("selected-checkpoint", checkpoint);
      const published = legacyPreset || preset;
      setText("fit", published?.evidence ?? (published ? "A published recipe is available for this model and platform."
        : "Check support for this model on the selected platform."));
      for (const code of codeBlocks) updateCode(code, commands[code.dataset.command]);
    }

    form.addEventListener("submit", event => event.preventDefault());
    form.addEventListener("input", event => {
      if ([checkpointField, backendField, drafterField].includes(event.target)) {
        legacyPreset = null;
        invalidLink = false;
      }
      if (event.target === checkpointField) {
        refreshDrafters();
        updateCheckpointDirectory();
      }
      render();
    });

    function renderFragment(readQuery = false) {
      const fragment = window.location.hash.slice(1);
      const target = document.getElementById(fragment);
      // A named bookmark overrides the default recipe carried by a legacy alias.
      if (!applyPreset(fragment)) {
        if (readQuery) applyQuery();
        applyFragment(fragment);
      }
      syncModelPicker();
      render();
      if (!root.contains(target)) return;
      const destination = target.closest("[hidden]") ? document.getElementById("choose-model") : target;
      for (let details = destination.closest("details"); root.contains(details); details = details.parentElement.closest("details")) {
        details.open = true;
      }
      destination.scrollIntoView();
    }
    window.addEventListener("hashchange", () => {
      renderFragment(!window.location.hash);
    });
    // A repeated table-of-contents link must reopen a step even when its hash is unchanged.
    document.addEventListener("click", event => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const link = event.target.closest('a[href^="#"]');
      if (link?.hash && link.hash === window.location.hash && root.contains(document.getElementById(link.hash.slice(1)))) {
        renderFragment();
      }
    });

    refreshDrafters();
    for (const control of root.querySelectorAll("[data-launch-control]")) control.hidden = false;
    renderFragment(true);
  }
})();
