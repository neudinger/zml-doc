import { launchCommand } from "./llmd-launch-commands.js";
import { compareCheckpoints, compareNames, modelFamily } from "./llmd-model-families.js";

document.querySelectorAll("[data-model-catalog]").forEach(catalog => {
  const matrix = catalog.querySelector(".model-catalog-table");
  const table = matrix?.querySelector("table");
  // Keep the server-rendered catalog available as a records view.
  if (!catalog || !table || new URLSearchParams(location.search).get("view") === "records") return;

  const search = catalog.querySelector('input[name="checkpoint"]');
  const capability = catalog.dataset.modelCatalog;
  const backendFilter = catalog.querySelector('select[name="backend"]');
  const precisionFilter = catalog.querySelector('select[name="precision"]');
  const pairingsOnly = catalog.querySelector('input[name="pairings"]');
  const status = catalog.querySelector('[role="status"]');
  const empty = catalog.querySelector("[data-model-empty]");
  const navigator = catalog.querySelector(".model-catalog-navigator");
  const familyResults = navigator.querySelector("[data-model-results]");
  const panel = catalog.querySelector(".model-catalog-recipe");
  const drafterSelect = panel.querySelector('select[name="drafter"]');
  drafterSelect.hidden = true;
  const drafterButton = document.createElement("button");
  drafterButton.type = "button";
  drafterButton.className = "model-catalog-drafter";
  drafterButton.setAttribute("aria-label", "Choose drafter");
  drafterButton.setAttribute("aria-haspopup", "menu");
  const drafterMenu = document.createElement("div");
  drafterMenu.id = "model-catalog-drafter-menu-" + capability;
  drafterMenu.className = "model-catalog-drafter-menu";
  drafterMenu.setAttribute("popover", "auto");
  drafterMenu.setAttribute("role", "menu");
  drafterMenu.setAttribute("aria-label", "Drafter");
  drafterButton.setAttribute("popovertarget", drafterMenu.id);
  panel.append(drafterButton, drafterMenu);
  drafterMenu.addEventListener("keydown", event => {
    const items = [...drafterMenu.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[next].focus();
    }
  });
  drafterMenu.addEventListener("toggle", event => {
    drafterButton.setAttribute("aria-expanded", String(event.newState === "open"));
    if (event.newState === "open") {
      positionDrafter();
      drafterMenu.querySelector('[aria-checked="true"]')?.focus();
    }
  });
  const launchCode = panel.querySelector("[data-model-launch] code");
  const detailRow = document.createElement("tr");
  detailRow.className = "model-catalog-detail-row";
  const detailCell = detailRow.insertCell();
  let selected = null;

  const [header, ...rows] = Array.from(table.rows);
  const sourceBody = rows[0]?.parentElement;
  const backends = {
    "NVIDIA CUDA": { key: "cuda", short: "CUDA" },
    "AMD ROCm": { key: "rocm", short: "ROCm" },
    "Apple Metal": { key: "metal", short: "Metal" },
    "Intel oneAPI": { key: "oneapi", short: "oneAPI" },
    "Google TPU": { key: "tpu", short: "TPU" },
    "Furiosa RNGD": { key: "furiosa", short: "RNGD" },
  };
  table.setAttribute("aria-label", "Models by backend");
  table.setAttribute("role", "table");
  table.createTHead().append(header);
  header.cells[0].scope = "col";
  header.cells[1].remove();
  const columns = Array.from(header.cells).slice(1).map(cell => {
    const backend = cell.textContent.trim();
    cell.scope = "col";
    cell.textContent = backends[backend].short;
    cell.setAttribute("aria-label", backend);
    backendFilter.add(new Option(backend, backend));
    return { cell, backend };
  });

  // Every row is rendered from the models.ziggy inventory using its capability flags.
  const profiles = new Map(rows.map(row => {
    const drafters = Array.from(row.querySelectorAll("[data-drafter]"), item => ({ id: item.dataset.drafter }));
    for (const item of row.querySelectorAll("[data-drafter][id]")) {
      const anchor = document.createElement("span");
      anchor.id = item.id;
      row.cells[0].append(anchor);
    }
    row.querySelector("[data-model-drafters]")?.remove();
    row.querySelector("[data-model-sources]")?.remove();
    return [row.dataset.checkpoint, { drafters }];
  }));

  const families = new Map();
  const precisions = new Set();
  const models = rows.map(row => {
    const series = row.cells[1].textContent.trim();
    return { row, name: row.dataset.checkpoint, series, familyName: modelFamily(series) || "Other models" };
  });
  models.sort((a, b) => compareNames(a.familyName, b.familyName) || compareCheckpoints(a.name, b.name));
  for (const { row, name, series, familyName } of models) {
    const [label, familyCell, ...backendCells] = Array.from(row.cells);
    const profile = profiles.get(name);
    familyCell.remove();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.append(...label.childNodes);
    label.replaceWith(heading);
    const cells = backendCells.map((cell, index) => {
      const { backend } = columns[index];
      const caption = document.createElement("span");
      caption.className = "model-catalog-backend";
      const { key, short } = backends[backend];
      caption.textContent = short;
      caption.setAttribute("aria-hidden", "true");
      const drafters = profile.drafters.filter(drafter => drafter.id !== "native");
      const modes = profile.drafters.some(drafter => drafter.id === "native") ? [{ id: "native" }] : [];
      if (!cell.querySelector("a[data-backend]")) {
        cell.prepend(caption);
        return { cell };
      }

      const precision = cell.querySelector("code")?.textContent.trim() || profile?.precision || "Unspecified";
      precisions.add(precision);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "model-catalog-cell";
      button.setAttribute("aria-label", `${name}, ${backend}, ${precision}`);
      button.setAttribute("aria-controls", panel.id);
      button.setAttribute("aria-pressed", "false");
      button.textContent = "✓";

      const dash = document.createElement("span");
      dash.textContent = "—";
      dash.hidden = true;
      cell.replaceChildren(caption, button, dash);
      const recipe = { name, backend, key, precision, modes, drafters, button, dash, row };
      button.addEventListener("click", () => selectRecipe(recipe));
      return { cell, recipe };
    });
    if (!families.has(familyName)) {
      const family = { name: familyName, body: table.createTBody(), checkpoints: [] };
      const heading = document.createElement("th");
      heading.scope = "rowgroup";
      heading.colSpan = columns.length + 1;
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "model-catalog-family-toggle";
      toggle.textContent = familyName;
      toggle.setAttribute("aria-expanded", "true");
      family.collapsed = false;
      toggle.addEventListener("click", () => {
        family.collapsed = !family.collapsed;
        toggle.setAttribute("aria-expanded", String(!family.collapsed));
        family.body.classList.toggle("is-collapsed", family.collapsed);
      });
      heading.append(toggle);
      family.body.insertRow().append(heading);
      heading.parentElement.className = "model-catalog-family-header";
      family.heading = heading;
      families.set(familyName, family);
    }
    const family = families.get(familyName);
    family.body.append(row);
    family.checkpoints.push({ row, name, series, cells });
  }
  if (sourceBody && !sourceBody.rows.length) sourceBody.remove();
  for (const row of rows) precisions.add(row.dataset.precision);
  for (const precision of precisions) precisionFilter.add(new Option(precision, precision));

  function quantity(count, singular, plural = singular + "s") {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function selectRecipe(recipe) {
    const previousDrafter = selected?.name === recipe?.name ? drafterSelect.value : undefined;
    selected?.button.setAttribute("aria-pressed", "false");
    selected?.row.removeAttribute("data-selected-model");
    selected = recipe;
    if (!recipe) familyResults.append(panel);
    detailRow.remove();
    panel.hidden = !recipe;
    if (!recipe) return;

    detailCell.colSpan = 1 + columns.filter(({ cell }) => !cell.hidden).length;
    detailCell.append(panel);
    recipe.row.after(detailRow);
    recipe.button.setAttribute("aria-pressed", "true");
    recipe.row.setAttribute("data-selected-model", "");
    const options = [new Option("none", "")];
    if (recipe.modes.some(mode => mode.id === "native")) options.push(new Option("native", "native"));
    const external = new Set(recipe.drafters.map(drafter => drafter.id));
    for (const id of external) options.push(new Option(id, id));
    drafterSelect.replaceChildren(...options);
    drafterSelect.value = options.some(option => option.value === previousDrafter) ? previousDrafter
      : recipe.modes.some(mode => mode.id === "native") ? "native" : "";
    updateLaunch();
  }

  function updateLaunch() {
    const chat = capability === "chat";
    const hasDrafters = chat && drafterSelect.options.length > 1;
    drafterButton.hidden = !hasDrafters;
    if (drafterMenu.matches(":popover-open")) drafterMenu.hidePopover();
    drafterMenu.replaceChildren(...[...drafterSelect.options].map(option => {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = option.textContent;
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(option.selected));
      item.addEventListener("click", () => {
        drafterSelect.value = option.value;
        updateLaunch();
        drafterButton.focus();
      });
      return item;
    }));
    launchCode.textContent = launchCommand({
      backend: selected.key,
      checkpoint: selected.name,
      drafter: hasDrafters ? drafterSelect.value : "",
      hasDrafters,
      port: 8000,
    });
    launchCode.dispatchEvent(new Event("codechange", { bubbles: true }));
    drafterMenu.style.fontSize = getComputedStyle(launchCode).fontSize;
    if (hasDrafters) {
      const anchor = document.createElement("span");
      anchor.className = "model-catalog-drafter-anchor";
      anchor.setAttribute("aria-hidden", "true");
      launchCode.append(anchor);
      // Wrap the final argument without adding any text to the copied command.
      const walker = document.createTreeWalker(launchCode, NodeFilter.SHOW_TEXT);
      let start;
      let node;
      while ((node = walker.nextNode())) {
        const newline = node.textContent.lastIndexOf("\n");
        if (newline !== -1) start = { node, offset: newline + 1 };
      }
      if (start) {
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEndAfter(anchor);
        const line = document.createElement("span");
        line.className = "model-catalog-drafter-line";
        line.append(range.extractContents());
        range.insertNode(line);
      }
      drafterButton.title = drafterSelect.selectedOptions[0].textContent;
      positionDrafter();
    }

  }

  function positionDrafter() {
    const anchor = launchCode.querySelector(".model-catalog-drafter-line");
    if (!anchor || drafterButton.hidden) return;
    const box = panel.getBoundingClientRect();
    const point = anchor.getBoundingClientRect();
    drafterButton.style.left = `${point.left - box.left - panel.clientLeft}px`;
    drafterButton.style.top = `${point.top - box.top - panel.clientTop}px`;
    drafterButton.style.width = `${point.width}px`;
    drafterButton.style.height = `${point.height}px`;
    drafterMenu.style.left = `${Math.max(8, Math.min(point.left, innerWidth - Math.min(640, innerWidth - 16) - 8))}px`;
    drafterMenu.style.top = `${point.bottom + 4}px`;
  }
  new ResizeObserver(positionDrafter).observe(panel);

  function updateFilters() {
    const query = search.value.trim().toLowerCase();
    const backend = backendFilter.value;
    const precision = precisionFilter.value;
    const filterCount = [backend, precision, pairingsOnly?.checked].filter(Boolean).length;
    catalog.querySelector("[data-model-filter-count]").textContent = filterCount ? " · " + filterCount : "";
    const visibleColumns = columns.map(({ cell, backend: label }) => {
      const visible = !backend || label === backend;
      cell.hidden = !visible;
      return visible;
    });
    matrix.toggleAttribute("data-single-backend", Boolean(backend));
    const offeredFamilies = [];
    const visibleColumnCount = 1 + visibleColumns.filter(Boolean).length;
    let checkpointCount = 0;
    let recipeCount = 0;

    for (const family of families.values()) {
      family.heading.colSpan = visibleColumnCount;
      const familyMatchesQuery = family.name.toLowerCase().includes(query);
      const matches = [];
      let visibleCheckpoints = 0;

      for (const checkpoint of family.checkpoints) {
        const checkpointMatches = familyMatchesQuery || checkpoint.name.toLowerCase().includes(query)
          || checkpoint.series.toLowerCase().includes(query);
        const countBefore = matches.length;
        checkpoint.cells.forEach(({ cell, recipe }, index) => {
          cell.hidden = !visibleColumns[index];
          if (!recipe) return;

          const matchesQuery = checkpointMatches || recipe.drafters.some(drafter => drafter.id.toLowerCase().includes(query));
          const visible = matchesQuery && !cell.hidden && (!precision || recipe.precision === precision)
            && (!pairingsOnly?.checked || recipe.drafters.length > 0);
          recipe.button.hidden = !visible;
          recipe.dash.hidden = visible;
          if (visible) matches.push(recipe);
        });
        const unlistedMatch = !checkpoint.cells.some(({ recipe }) => recipe) && checkpointMatches
          && !backend && !pairingsOnly?.checked && (!precision || checkpoint.row.dataset.precision === precision);
        checkpoint.row.hidden = matches.length === countBefore && !unlistedMatch;
        if (!checkpoint.row.hidden) visibleCheckpoints++;
      }

      family.matches = matches;
      family.checkpointCount = visibleCheckpoints;
      family.body.hidden = !visibleCheckpoints;
      if (!visibleCheckpoints) continue;

      offeredFamilies.push(family);
      checkpointCount += visibleCheckpoints;
      recipeCount += matches.length;
    }

    empty.hidden = offeredFamilies.length > 0;
    navigator.hidden = !empty.hidden;
    status.textContent = [
      quantity(offeredFamilies.length, "family", "families"),
      quantity(checkpointCount, "model"),
      quantity(recipeCount, "model/backend pair"),
    ].join(" · ");
    const matches = offeredFamilies.flatMap(family => family.matches);
    selectRecipe(matches.includes(selected) ? selected : null);
  }

  search.addEventListener("input", updateFilters);
  backendFilter.addEventListener("change", updateFilters);
  precisionFilter.addEventListener("change", updateFilters);
  drafterSelect.addEventListener("change", updateLaunch);

  matrix.classList.add("is-interactive");
  catalog.querySelector(".model-catalog-toolbar").hidden = false;
  pairingsOnly?.addEventListener("change", updateFilters);
  updateFilters();
});
