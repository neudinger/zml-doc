(() => {
  const map = document.getElementById("system-map");
  const svg = map.querySelector("svg");
  const picker = map.querySelector("[data-architecture-picker]");
  const readout = document.getElementById("architecture-component-details");
  const title = readout.querySelector("[data-architecture-title]");
  const layerName = readout.querySelector("[data-architecture-layer]");
  const detail = readout.querySelector("[data-architecture-detail]");
  const referenceLink = readout.querySelector("[data-architecture-reference]");
  const groups = new Map();
  const components = new Map();
  let selected;

  function select(component) {
    selected?.node.setAttribute("aria-pressed", "false");
    selected = component;
    picker.value = component?.id ?? "";
    readout.hidden = !component;
    if (!component) return;

    component.node.setAttribute("aria-pressed", "true");
    title.textContent = component.label;
    layerName.textContent = component.layer;
    detail.textContent = component.node.dataset.detail;
    const target = document.getElementById(component.node.dataset.reference ?? "");
    referenceLink.hidden = !target;
    if (target) referenceLink.href = "#" + target.id;
    else referenceLink.removeAttribute("href");
  }

  for (const node of svg.querySelectorAll("[data-detail]")) {
    const layer = node.closest("[data-layer]").dataset.layer;
    const label = node.querySelector("text").textContent.trim();
    const id = String(components.size + 1);
    const component = { id, node, layer, label };
    components.set(id, component);
    if (!groups.has(layer)) {
      const group = document.createElement("optgroup");
      group.label = layer;
      picker.append(group);
      groups.set(layer, group);
    }
    groups.get(layer).append(new Option(label, id));

    node.setAttribute("role", "button");
    node.setAttribute("tabindex", "0");
    node.setAttribute("aria-label", `${label} · ${layer}`);
    node.setAttribute("aria-pressed", "false");
    node.setAttribute("aria-controls", readout.id);
    node.addEventListener("click", () => select(selected === component ? undefined : component));
    node.addEventListener("keydown", event => {
      if (event.key === "Escape") select(undefined);
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      if (!event.repeat) select(selected === component ? undefined : component);
    });
  }

  picker.addEventListener("change", () => select(components.get(picker.value)));
  picker.closest("label").hidden = false;
})();
