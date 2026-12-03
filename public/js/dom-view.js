"use strict";
// Templates contain application-owned markup and opaque placeholders only.
// User values stay outside the HTML parser and are assigned to the resulting DOM.
window.MoaView = (() => {
  // getRandomValues also works on an HTTP LAN demo; randomUUID requires HTTPS.
  const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
    n.toString(16).padStart(8, "0"),
  ).join("");
  const prefix = `moavalue-${nonce}-`;
  const pattern = new RegExp(`${prefix}\\d+`, "g");
  const values = new Map();
  let serial = 0,
    cleanupQueued = false;
  function bindValue(value = "") {
    const key = prefix + ++serial;
    values.set(key, String(value ?? ""));
    // Builders and mounting are synchronous. Discard unused language/branch values
    // too, without retaining user data for the lifetime of the page.
    if (!cleanupQueued) {
      cleanupQueued = true;
      queueMicrotask(() => {
        values.clear();
        cleanupQueued = false;
      });
    }
    return key;
  }
  function resolve(source) {
    // One pass: a value containing placeholder-like text remains literal text.
    return source.replace(pattern, (key) => {
      if (!values.has(key)) throw new Error("View value outlived its render");
      return values.get(key);
    });
  }
  function safeHref(value) {
    if (value.startsWith("#")) return value;
    try {
      const url = new URL(value, location.href);
      if (
        url.protocol === "https:" ||
        (url.origin === location.origin && url.protocol === "http:")
      )
        return value;
    } catch {}
    return null;
  }
  function fragment(markup) {
    const template = document.createElement("template");
    // The only HTML sink: never pass API data here directly; bindValue holds it
    // in `values`. Tags/classes/structure and locally generated QR SVG are trusted.
    template.innerHTML = markup;
    const root = template.content;
    for (const el of root.querySelectorAll("*")) {
      if (["SCRIPT", "IFRAME", "OBJECT", "EMBED"].includes(el.tagName))
        throw new Error("Active content is not a view template");
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name) || attr.name === "srcdoc")
          throw new Error("Inline script is not a view attribute");
        if (!attr.value.includes(prefix)) continue;
        const value = resolve(attr.value);
        if (
          attr.name === "value" &&
          ["INPUT", "TEXTAREA", "OPTION", "SELECT"].includes(el.tagName)
        ) {
          el.removeAttribute(attr.name);
          el.value = value;
        } else if (attr.name === "href" && el.tagName === "A") {
          const href = safeHref(value);
          if (href === null) el.removeAttribute("href");
          else el.setAttribute("href", href);
        } else if (
          attr.name === "title" ||
          attr.name.startsWith("aria-") ||
          attr.name.startsWith("data-")
        ) {
          el.setAttribute(attr.name, value);
        } else {
          throw new Error(`Unsupported data binding: ${attr.name}`);
        }
      }
    }
    // textarea contents are form values, not HTML or display text.
    for (const el of root.querySelectorAll("textarea")) {
      const value = resolve(el.textContent);
      el.textContent = "";
      el.value = value;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.textContent.includes(prefix))
        node.textContent = resolve(node.textContent);
    }
    return root;
  }
  function render(target, markup) {
    target.replaceChildren(fragment(markup));
  }
  function append(target, markup) {
    target.append(fragment(markup));
  }
  return Object.freeze({ bindValue, render, append });
})();
