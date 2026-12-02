import { launchCommand } from "./llmd-launch-commands.js";
import { compareCheckpoints, compareNames, modelFamily } from "./llmd-model-families.js";

const platformStorageKey = "llmd-model-platform";
let lastPlatform;
try { lastPlatform = localStorage.getItem(platformStorageKey); } catch {}

function rememberPlatform(key) {
  lastPlatform = key;
  try { localStorage.setItem(platformStorageKey, key); } catch {}
}

document.querySelectorAll("[data-model-catalog]").forEach(catalog => {
  const matrix = catalog.querySelector(".model-catalog-table");
  const table = matrix?.querySelector("table");
  if (!table) return;

  const search = catalog.querySelector('input[name="checkpoint"]');
  const capability = catalog.dataset.modelCatalog;
  const backendFilter = catalog.querySelector('select[name="backend"]');
  const precisionFilter = catalog.querySelector('select[name="precision"]');
  const draftersOnly = catalog.querySelector('input[name="drafters"]');
  const status = catalog.querySelector('[role="status"]');
  const empty = catalog.querySelector("[data-model-empty]");
  const navigator = catalog.querySelector(".model-catalog-navigator");
  const panelTemplate = catalog.querySelector('template[data-model-recipe]');
  const terminals = new Map();
  let terminalIndex = 0;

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

  const families = new Map();
  const precisions = new Set(rows.map(row => row.dataset.precision));
  const models = rows.map(row => {
    const series = row.cells[1].textContent.trim();
    return { row, name: row.dataset.checkpoint, series, familyName: modelFamily(series) || "Other models" };
  });
  models.sort((a, b) => compareNames(a.familyName, b.familyName) || compareCheckpoints(a.name, b.name));
  for (const { row, name, series, familyName } of models) {
    const [label, familyCell, ...backendCells] = Array.from(row.cells);
    const drafters = [...new Set(Array.from(row.querySelectorAll("[data-drafter]"), item => item.dataset.drafter))];
    row.querySelector("[data-model-drafters]")?.remove();
    row.querySelector("[data-model-sources]")?.remove();
    const precision = row.dataset.precision;
    familyCell.remove();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.append(...label.childNodes);
    if (capability === "chat") {
      heading.querySelector(".model-catalog-external").after(document.createTextNode(` (${quantity(drafters.length, "drafter")})`));
    }
    label.replaceWith(heading);
    const panelId = `${panelTemplate.id}-${terminalIndex++}`;
    const cells = backendCells.map((cell, index) => {
      const { backend } = columns[index];
      const caption = document.createElement("span");
      caption.className = "model-catalog-backend";
      const { key, short } = backends[backend];
      caption.textContent = short;
      caption.setAttribute("aria-hidden", "true");
      if (!cell.querySelector("a[data-backend]")) {
        cell.prepend(caption);
        return { cell };
      }

      const button = document.createElement("button");
      button.type = "button";
      button.className = "model-catalog-cell";
      button.setAttribute("aria-label", `${name}, ${backend}, ${precision}`);
      button.setAttribute("aria-controls", panelId);
      button.setAttribute("aria-pressed", "false");
      button.textContent = "✓";

      const dash = document.createElement("span");
      dash.textContent = "—";
      dash.hidden = true;
      cell.replaceChildren(caption, button, dash);
      const recipe = { name, backend, key, precision, drafters, button, dash, row, panelId };
      button.addEventListener("click", () => toggleRecipe(recipe));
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
    family.checkpoints.push({ row, name, series, cells, drafters });
  }
  if (sourceBody && !sourceBody.rows.length) sourceBody.remove();
  for (const precision of precisions) precisionFilter.add(new Option(precision, precision));

  function quantity(count, singular, plural = singular + "s") {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function toggleRecipe(recipe) {
    rememberPlatform(recipe.key);
    selectRecipe(recipe, true);
  }

  function selectRecipe(recipe, toggle = false) {
    let terminal = terminals.get(recipe.row);
    if (!terminal) {
      terminal = createTerminal(recipe);
      terminals.set(recipe.row, terminal);
    }
    terminal.selectRecipe(toggle && terminal.recipe === recipe ? null : recipe);
    refreshTerminals();
  }

  function revealModel() {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const target = document.getElementById(id);
    if (!target?.matches("[data-model-name]") || !catalog.contains(target)) return;
    const row = target.closest("tr");
    const family = [...families.values()].find(family => family.checkpoints.some(model => model.row === row));
    const model = family?.checkpoints.find(model => model.row === row);
    if (!model) return;

    search.value = "";
    precisionFilter.value = "";
    if (draftersOnly) draftersOnly.checked = false;
    const recipes = model.cells.map(cell => cell.recipe).filter(Boolean);
    const recipe = recipes.find(recipe => recipe.key === lastPlatform) || recipes[0];
    if (recipe && backendFilter.value && backendFilter.value !== recipe.backend) backendFilter.value = "";
    family.collapsed = false;
    family.body.classList.remove("is-collapsed");
    family.heading.querySelector("button").setAttribute("aria-expanded", "true");
    updateFilters();
    if (recipe) selectRecipe(recipe);
    requestAnimationFrame(() => {
      const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--docs-sticky-top")) || 0;
      const headerHeight = table.tHead.getBoundingClientRect().height;
      window.scrollBy({ top: row.getBoundingClientRect().top - top - headerHeight - 8, behavior: "instant" });
    });
  }

  function refreshTerminals() {
    for (const [row, terminal] of terminals) {
      const { recipe, panel, drafterMenu, detailRow } = terminal;
      panel.hidden = !recipe || recipe.button.hidden || recipe.button.parentElement.hidden;
      if (panel.hidden && drafterMenu.matches(":popover-open")) drafterMenu.hidePopover();
      detailRow.cells[0].colSpan = 1 + columns.filter(({ cell }) => !cell.hidden).length;
      detailRow.hidden = panel.hidden;
      row.toggleAttribute("data-selected-model", !detailRow.hidden);
    }
  }

  function createTerminal(initialRecipe) {
    const panel = panelTemplate.content.firstElementChild.cloneNode(true);
    panel.id = initialRecipe.panelId;
    const detailRow = document.createElement("tr");
    detailRow.className = "model-catalog-detail-row";
    detailRow.insertCell().append(panel);
    initialRecipe.row.after(detailRow);
    let selected = null;
    const drafterSelect = panel.querySelector('select[name="drafter"]');
    drafterSelect.hidden = true;
    const drafterButton = document.createElement("button");
    drafterButton.type = "button";
    drafterButton.className = "model-catalog-drafter";
    drafterButton.setAttribute("aria-label", "Choose drafter");
    drafterButton.setAttribute("aria-haspopup", "menu");
    const drafterMenu = document.createElement("div");
    drafterMenu.id = panel.id + "-drafter-menu";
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
    drafterSelect.addEventListener("change", updateLaunch);

    function selectRecipe(recipe) {
      const previousDrafter = selected ? drafterSelect.value : undefined;
      selected?.button.setAttribute("aria-pressed", "false");
      selected = recipe;
      if (!recipe) return;

      recipe.button.setAttribute("aria-pressed", "true");
      panel.setAttribute("aria-label", `${recipe.name}, ${recipe.backend} launch command`);
      const options = [new Option("none", ""), ...recipe.drafters.map(id => new Option(id, id))];
      drafterSelect.replaceChildren(...options);
      drafterSelect.value = options.some(option => option.value === previousDrafter) ? previousDrafter
        : recipe.drafters.includes("native") ? "native" : "";
      updateLaunch();
    }

    return { panel, detailRow, drafterMenu, selectRecipe, get recipe() { return selected; } };
  }

  function updateFilters() {
    const query = search.value.trim().toLowerCase();
    const backend = backendFilter.value;
    const precision = precisionFilter.value;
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
          || checkpoint.series.toLowerCase().includes(query)
          || checkpoint.drafters.some(id => id.toLowerCase().includes(query));
        const matchesDrafterFilter = !draftersOnly?.checked || checkpoint.drafters.length > 0;
        const countBefore = matches.length;
        checkpoint.cells.forEach(({ cell, recipe }, index) => {
          cell.hidden = !visibleColumns[index];
          if (!recipe) return;

          const visible = checkpointMatches && matchesDrafterFilter && !cell.hidden && (!precision || recipe.precision === precision);
          recipe.button.hidden = !visible;
          recipe.dash.hidden = visible;
          if (visible) matches.push(recipe);
        });
        const unlistedMatch = !checkpoint.cells.some(({ recipe }) => recipe) && checkpointMatches
          && !backend && matchesDrafterFilter
          && (!precision || checkpoint.row.dataset.precision === precision);
        checkpoint.row.hidden = matches.length === countBefore && !unlistedMatch;
        if (!checkpoint.row.hidden) visibleCheckpoints++;
      }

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
    refreshTerminals();
  }

  search.addEventListener("input", updateFilters);
  backendFilter.addEventListener("change", () => {
    if (backends[backendFilter.value]) rememberPlatform(backends[backendFilter.value].key);
    updateFilters();
  });
  precisionFilter.addEventListener("change", updateFilters);
  draftersOnly?.addEventListener("change", updateFilters);
  matrix.classList.add("is-interactive");
  catalog.querySelector(".model-catalog-toolbar").hidden = false;
  updateFilters();
  window.addEventListener("hashchange", revealModel);
  catalog.addEventListener("click", event => {
    const link = event.target.closest("a[data-model-name]");
    if (link && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && link.hash === location.hash) revealModel();
  });
  revealModel();
});
