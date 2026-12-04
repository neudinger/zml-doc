(() => {
  const prism = window.Prism;
  if (!prism) return;

  prism.languages.insertBefore("bash", "parameter", {
    "zml-long-option": {
      pattern: /(^|\s)--[a-zA-Z][\w-]*(?=[=\s]|$)/,
      lookbehind: true,
      alias: "variable",
    },
  });

  prism.languages.insertBefore("bash", "function", {
    "zml-command": {
      pattern: /(^[ \t]*)(?:bazel|bazelisk|brew|docker|llmd|nvidia-smi|uvx|zml-smi)(?=\s|$)/m,
      lookbehind: true,
      alias: "function",
    },
    "zml-backend-flag": {
      pattern: /(^|[ \t])--@zml\/\/platforms:[a-z]+=(?:true|false)(?=\s|$)/m,
      lookbehind: true,
      alias: "attr-name",
    },
  });

  const bazelInvocation = /(^[ \t]*(?:[A-Za-z_]\w*=\S+[ \t]+)*)(?:bazel|bazelisk)[ \t]+[a-z][\w-]*(?=\s|$)/m;
  prism.languages["shell-bazel"] = prism.languages.extend("bash", {});
  prism.languages.insertBefore("shell-bazel", "assign-left", {
    "bazel-invocation": {
      pattern: bazelInvocation,
      lookbehind: true,
      inside: {
        "zml-command": { pattern: /^bazel(?:isk)?\b/, alias: "function" },
        keyword: /[a-z][\w-]*$/,
      },
    },
  });
  prism.languages.insertBefore("shell-bazel", "operator", {
    "bazel-target": {
      pattern: /(^|[ \t=])(?:@@?[\w.+~-]+)?\/\/[\w./+-]*(?::[\w.*+/-]+)?(?=\s|$)/m,
      lookbehind: true,
      alias: "string",
    },
  });

  prism.languages.starlark = prism.languages.extend("python", {
    string: {
      ...prism.languages.python.string,
      inside: {
        "starlark-label": {
          pattern: /^(["'])(?:(?:@@?[\w.+~-]+)?\/\/[\w./+-]*(?::[\w.*+/-]+)?|:[\w.*+/-]+|@@?[\w.+~-]+)\1$/,
          alias: "constant",
        },
      },
    },
  });
  prism.languages.insertBefore("starlark", "keyword", {
    "starlark-load": { pattern: /\bload(?=\s*\()/, alias: "keyword" },
  });
  prism.languages.insertBefore("starlark", "operator", {
    "starlark-call": { pattern: /\b[A-Za-z_]\w*(?=\s*\()/, alias: "function" },
    "starlark-argument": /\b[A-Za-z_]\w*(?=\s*=(?!=))/,
  });

  prism.languages.markdown = {
    heading: { pattern: /^ {0,3}#{1,6}(?:[ \t]+.*|(?=\r?$))/m, alias: "keyword" },
    "inline-code": { pattern: /(^|[^`])(`+)(?!`)[^\r\n]*?\2(?!`)/, lookbehind: true, alias: "string" },
    link: { pattern: /!?\[[^\]\r\n]+\]\([^\r\n)]+\)/, alias: "string" },
    "list-marker": { pattern: /(^ {0,3})(?:[-+*]|\d+[.)])(?=[ \t])/m, lookbehind: true, alias: "attr-name" },
  };

  prism.languages.sse = {
    comment: /^:.*/m,
    done: { pattern: /(^data:[ \t]*)\[DONE\](?=[ \t]*\r?$)/m, lookbehind: true, alias: "constant" },
    "json-data": {
      pattern: /(^data:[ \t]*)(?:\{[^\r\n]*\}|\[[^\r\n]*\])(?=[ \t]*\r?$)/m,
      lookbehind: true,
      inside: prism.languages.json,
    },
    field: { pattern: /^(?:data|event|id|retry)(?=:)/m, alias: "attr-name" },
  };

  function appendTokens(parent, tokens) {
    for (const token of tokens) {
      if (typeof token === "string") {
        parent.append(token);
        continue;
      }

      const span = document.createElement("span");
      span.classList.add("token", token.type);
      if (token.alias) span.classList.add(...[].concat(token.alias));
      appendTokens(span, [].concat(token.content));
      parent.append(span);
    }
  }

  function highlight(code) {
    const language = [...code.classList]
      .map(name => name.replace(/^(?:lang|language)-/, ""))
      .find(name => Object.hasOwn(prism.languages, name) && typeof prism.languages[name] === "object");
    if (!language || language === "text") return;

    const source = code.textContent;
    const isShell = language === "sh" || language === "bash";
    const grammar = isShell && bazelInvocation.test(source) ? "shell-bazel" : language;
    const highlighted = document.createDocumentFragment();
    appendTokens(highlighted, prism.tokenize(source, prism.languages[grammar]));
    code.replaceChildren(highlighted);
  }

  const codeSelector = ".prose pre:not([aria-hidden='true']) > code[class]:not([data-no-highlight])";
  for (const code of document.querySelectorAll(codeSelector)) highlight(code);
  document.addEventListener("codechange", event => {
    if (event.target.matches(codeSelector)) highlight(event.target);
  });
})();
