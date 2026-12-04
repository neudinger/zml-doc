(() => {
  const languageNames = new Map([
    ["bash", "Shell"], ["sh", "Shell"], ["shell", "Shell"], ["json", "JSON"], ["markdown", "Markdown"],
    ["promql", "PromQL"], ["python", "Python"], ["py", "Python"], ["sse", "SSE"],
    ["starlark", "Starlark"], ["yaml", "YAML"], ["yml", "YAML"], ["zig", "Zig"], ["text", "Plain text"],
  ]);
  const status = document.createElement("span");
  status.className = "code-copy-status";
  status.setAttribute("role", "status");
  document.body.append(status);

  const initialized = new WeakSet();
  function initialize(code) {
    if (initialized.has(code)) return;
    initialized.add(code);
    const pre = code.parentElement;
    const body = pre.parentElement.matches("[data-code-block-body]") ? pre.parentElement : pre;
    const block = document.createElement("div");
    block.className = "code-block";
    const header = document.createElement("div");
    header.className = "code-block-header";
    const previous = body.previousElementSibling;
    const label = previous?.matches(".command-language") ? previous
      : previous?.querySelector(":scope > .command-language:only-child") || document.createElement("span");
    const language = [...code.classList]
      .map(name => name.replace(/^(?:lang|language)-/, ""))
      .find(name => languageNames.has(name)) ?? "text";
    label.textContent = languageNames.get(language);
    label.classList.add("command-language", "icon-code");

    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.textContent = "Copy";
    button.setAttribute("aria-label", code.dataset.copyLabel || code.closest("[data-copy-label]")?.dataset.copyLabel || label.title || "Copy code");

    let resetTimer;
    let copying = false;
    let version = 0;
    code.addEventListener("codechange", () => {
      version++;
      clearTimeout(resetTimer);
      button.textContent = "Copy";
      button.removeAttribute("data-copied");
      status.textContent = "";
    });
    button.addEventListener("click", async () => {
      if (copying) return;
      copying = true;
      clearTimeout(resetTimer);
      status.textContent = "";
      const copiedVersion = version;

      try {
        await navigator.clipboard.writeText(code.textContent);
        if (version !== copiedVersion) return;
        button.textContent = "Copied";
        button.setAttribute("data-copied", "");
        status.textContent = "Code copied to clipboard.";
      } catch {
        if (version !== copiedVersion) return;
        button.textContent = "Select code to copy";
        status.textContent = "Clipboard unavailable. Select the code to copy it.";
      } finally {
        copying = false;
        if (version === copiedVersion) {
          resetTimer = setTimeout(() => {
            button.textContent = "Copy";
            button.removeAttribute("data-copied");
          }, 3000);
        }
      }
    });

    body.replaceWith(block);
    header.append(label, button);
    if (previous?.matches("p") && !previous.hasChildNodes()) previous.remove();
    block.append(header, body);
  }

  const selector = ".prose pre:not([aria-hidden='true']) > code";
  for (const code of document.querySelectorAll(selector)) initialize(code);
  document.addEventListener("codechange", event => {
    if (event.target.matches(selector)) initialize(event.target);
  });
})();
