$(window).on("load", function () {
  function enforceNewTabForExternalLinks(root) {
    if (!root) {
      return;
    }

    root.querySelectorAll("a[href]").forEach(function (link) {
      const href = link.getAttribute("href");

      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
        return;
      }

      try {
        const url = new URL(href, window.location.href);
        if (url.origin !== window.location.origin) {
          link.setAttribute("target", "_blank");

          const relTokens = new Set((link.getAttribute("rel") || "").split(/\s+/).filter(Boolean));
          relTokens.add("noopener");
          relTokens.add("noreferrer");
          link.setAttribute("rel", Array.from(relTokens).join(" "));
        }
      } catch (_error) {
        // Ignore malformed URLs.
      }
    });
  }

  // The d-footnote template has line breaks around and inside its <sup>, which render as a space before
  // the number (and let it wrap onto its own line). Drop them so the number sits against the text.
  function removeBlankTextNodes(parent) {
    Array.from(parent.childNodes).forEach(function (node) {
      if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim()) {
        node.remove();
      }
    });
  }

  // d-hover-box places its popup at node.offsetTop, which is measured from the node's offsetParent. That is often
  // not the box's own containing block: inside a table it is the <td>, and for a citation inside a footnote it skips
  // the footnote's popup (hidden in shadow DOM), so those popups landed far from their trigger. Instead, put the box
  // at the top of its containing block, whatever that is, and measure the distance down to the node.
  const HoverBox = window.customElements.get("d-hover-box");
  if (HoverBox) {
    HoverBox.prototype.showAtNode = function (node) {
      this.style.top = "0px";
      this.style.display = "block"; // no position to measure while hidden
      this.show([0, node.getBoundingClientRect().bottom - this.getBoundingClientRect().top]);
    };
  }

  document.querySelectorAll("d-footnote").forEach(function (footnote) {
    removeBlankTextNodes(footnote.shadowRoot);
    removeBlankTextNodes(footnote.shadowRoot.querySelector("sup"));
    footnote.shadowRoot.querySelector("sup > span").setAttribute("style", "color: var(--global-theme-color);");
    footnote.shadowRoot
      .querySelector("d-hover-box")
      .shadowRoot.querySelector("style")
      .sheet.insertRule(".panel {background-color: var(--global-bg-color) !important;}");
    footnote.shadowRoot
      .querySelector("d-hover-box")
      .shadowRoot.querySelector("style")
      .sheet.insertRule(".panel {border-color: var(--global-divider-color) !important;}");
  });
  // Override styles of the citations.
  document.querySelectorAll("d-cite").forEach(function (cite) {
    cite.shadowRoot.querySelector("div > span").setAttribute("style", "color: var(--global-theme-color);");
    cite.shadowRoot.querySelector("style").sheet.insertRule("ul li a {color: var(--global-text-color) !important; text-decoration: none;}");
    cite.shadowRoot.querySelector("style").sheet.insertRule("ul li a:hover {color: var(--global-theme-color) !important;}");
    const hoverBoxRoot = cite.shadowRoot.querySelector("d-hover-box").shadowRoot;
    hoverBoxRoot.querySelector("style").sheet.insertRule(".panel {background-color: var(--global-bg-color) !important;}");
    hoverBoxRoot.querySelector("style").sheet.insertRule(".panel {border-color: var(--global-divider-color) !important;}");

    // d-cite and its hover content are shadow DOM islands, so common.js cannot reach these links.
    enforceNewTabForExternalLinks(cite.shadowRoot);
    enforceNewTabForExternalLinks(hoverBoxRoot);

    const observer = new MutationObserver(function () {
      enforceNewTabForExternalLinks(cite.shadowRoot);
      enforceNewTabForExternalLinks(hoverBoxRoot);
    });

    observer.observe(cite.shadowRoot, { childList: true, subtree: true });
    observer.observe(hoverBoxRoot, { childList: true, subtree: true });
  });
});
