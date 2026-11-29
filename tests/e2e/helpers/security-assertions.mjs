import assert from "node:assert/strict";

export const MARKDOWN_CONTAINER_SELECTOR =
  '[data-markdown-bio="true"], [data-markdown="true"], .profile-about-markdown, .profile-callout-markdown, .profile-markdown';

const ALLOWED_LOCAL_HTTP_HOSTNAMES = new Set(["localhost", "127.0.0.1", "mangaba.local"]);

export async function auditDomSecurity(
  page,
  rootSelector = ".mangaba-profile-root",
  { allowedOrigins = [] } = {},
) {
  const findings = await page.evaluate(
    ({ rootSel, mdSel, extraOrigins }) => {
      let root = document.body;
      if (rootSel !== null && rootSel !== undefined) {
        root = document.querySelector(rootSel);
        if (!root) {
          return { missingRoot: true, rootSel };
        }
      }

      const allowedOriginSet = new Set(extraOrigins);
      const allowedHttpHosts = new Set(["localhost", "127.0.0.1", "mangaba.local"]);
      const dangerousTags = [];

      for (const el of document.body.querySelectorAll("script, iframe, object, embed")) {
        if (el.tagName === "SCRIPT") {
          const isInsideProfileRoot = root !== document.body && root.contains(el);
          const src = el.getAttribute("src") || "";
          const isAppDevScript =
            !isInsideProfileRoot &&
            el.textContent.trim() === "" &&
            el.getAttribute("type") === "module" &&
            (src.startsWith("/src/") ||
              src.startsWith("/@vite/") ||
              src.startsWith("/assets/") ||
              src.startsWith(`${window.location.origin}/src/`) ||
              src.startsWith(`${window.location.origin}/assets/`));
          if (isAppDevScript) continue;
        }
        dangerousTags.push(el.outerHTML.slice(0, 120));
      }

      const eventHandlers = [];
      const unsafeLinks = [];
      const unsafeInlineStyles = [];
      const inlineStylesInMarkdown = [];
      const svgInMarkdown = [];

      function stripControlsAndWs(val) {
        return String(val || "").replace(/[\u0000-\u0020\u007f]+/g, "");
      }

      function checkUrlToken(rawToken, attrName) {
        const compact = stripControlsAndWs(rawToken);
        const lower = compact.toLowerCase();
        if (!lower) return null;
        if (
          lower.startsWith("javascript:") ||
          lower.startsWith("vbscript:") ||
          lower.startsWith("file:") ||
          lower.startsWith("data:text/html") ||
          lower.startsWith("data:image/svg+xml")
        ) {
          return `Blocked scheme in ${attrName}`;
        }
        if (lower.startsWith("data:")) {
          if (attrName === "href" || attrName === "action" || attrName === "formaction") {
            return `Blocked data: URL in ${attrName}`;
          }
          if (!/^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,/i.test(compact)) {
            return `Blocked non-raster data: URL in ${attrName}`;
          }
        }
        if (lower.startsWith("http://")) {
          try {
            const parsed = new URL(compact);
            const ok =
              allowedHttpHosts.has(parsed.hostname) || allowedOriginSet.has(parsed.origin);
            if (!ok) return `Insecure http:// host (${parsed.hostname})`;
          } catch {
            return "Malformed http:// URL";
          }
        }
        return null;
      }

      function checkInlineStyleSafety(rawStyle) {
        const strippedComments = String(rawStyle || "").replace(/\/\*[\s\S]*?\*\//g, "");
        const decoded = strippedComments.replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex) => {
          const code = parseInt(hex, 16);
          return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
        });
        const compact = stripControlsAndWs(decoded).toLowerCase();
        if (
          compact.includes("url(http://") ||
          compact.includes("url('http://") ||
          compact.includes('url("http://') ||
          compact.includes("javascript:") ||
          compact.includes("vbscript:") ||
          compact.includes("expression(") ||
          compact.includes("behavior:") ||
          compact.includes("-moz-binding") ||
          compact.includes("data:image/svg+xml") ||
          compact.includes("data:text/html")
        ) {
          return true;
        }
        return false;
      }

      const urlAttrs = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "data"]);

      for (const el of document.body.querySelectorAll("*")) {
        for (const attr of el.attributes) {
          const name = attr.name.toLowerCase();
          const val = attr.value || "";
          if (name.startsWith("on")) {
            eventHandlers.push({ tag: el.tagName, attr: name, val: val.slice(0, 80) });
          }
          if (urlAttrs.has(name) && val) {
            const issue = checkUrlToken(val, name);
            if (issue) {
              unsafeLinks.push({ tag: el.tagName, attr: name, issue, val: val.slice(0, 120) });
            }
          }
          if (name === "srcset" && val) {
            for (const candidate of val.split(",")) {
              const token = candidate.trim().split(/\s+/)[0] || "";
              if (!token) continue;
              const issue = checkUrlToken(token, "srcset");
              if (issue) {
                unsafeLinks.push({ tag: el.tagName, attr: "srcset", issue, val: token.slice(0, 120) });
              }
            }
          }
        }
        if (el.hasAttribute("style")) {
          const styleVal = el.getAttribute("style") || "";
          if (checkInlineStyleSafety(styleVal)) {
            unsafeInlineStyles.push({ tag: el.tagName, style: styleVal.slice(0, 120) });
          }
          if (el.closest(mdSel)) {
            inlineStylesInMarkdown.push({ tag: el.tagName, style: styleVal.slice(0, 120) });
          }
        }
        if (el.tagName.toLowerCase() === "svg" && el.closest(mdSel)) {
          svgInMarkdown.push(el.outerHTML.slice(0, 120));
        }
      }

      return {
        missingRoot: false,
        xssMarker: window.__xss,
        dangerousTags,
        eventHandlers,
        unsafeLinks,
        unsafeInlineStyles,
        inlineStylesInMarkdown,
        svgInMarkdown,
      };
    },
    { rootSel: rootSelector, mdSel: MARKDOWN_CONTAINER_SELECTOR, extraOrigins: allowedOrigins },
  );

  assert.ok(!findings.missingRoot, `Expected root selector "${rootSelector}" to exist in DOM`);
  assert.equal(findings.xssMarker, undefined, `XSS marker triggered: window.__xss=${findings.xssMarker}`);
  assert.equal(findings.dangerousTags.length, 0, `Dangerous tags found in DOM: ${JSON.stringify(findings.dangerousTags)}`);
  assert.equal(findings.eventHandlers.length, 0, `Inline event handlers found: ${JSON.stringify(findings.eventHandlers)}`);
  assert.equal(findings.unsafeLinks.length, 0, `Unsafe href/src/srcset/action attributes found: ${JSON.stringify(findings.unsafeLinks)}`);
  assert.equal(findings.unsafeInlineStyles.length, 0, `Dangerous inline style attributes found: ${JSON.stringify(findings.unsafeInlineStyles)}`);
  assert.equal(findings.inlineStylesInMarkdown.length, 0, `Inline styles found inside Markdown: ${JSON.stringify(findings.inlineStylesInMarkdown)}`);
  assert.equal(findings.svgInMarkdown.length, 0, `<svg> elements found inside Markdown: ${JSON.stringify(findings.svgInMarkdown)}`);

  return findings;
}

export function assertZeroExternalHttpRequests(page, { allowedOrigins = [] } = {}) {
  const allowedOriginSet = new Set(allowedOrigins);
  const insecureHttp = page.getRequests().filter((r) => {
    let parsed;
    try {
      parsed = new URL(r.url);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:") return false;
    if (ALLOWED_LOCAL_HTTP_HOSTNAMES.has(parsed.hostname)) return false;
    if (allowedOriginSet.has(parsed.origin)) return false;
    return true;
  });
  assert.equal(
    insecureHttp.length,
    0,
    `Insecure external http:// network requests detected: ${insecureHttp.map((r) => r.url).join(", ")}`,
  );
}
