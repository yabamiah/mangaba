import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { createValidPngBuffer } from "../fixtures/assets/asset-generator.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const DEFAULT_DIST_DIR = join(REPO_ROOT, "dist");
const ASSETS_FIXTURE_DIR = resolve(import.meta.dirname, "../fixtures/assets");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
};

const KEY_DEFS = {
  Enter: { key: "Enter", code: "Enter", keyCode: 13 },
  Tab: { key: "Tab", code: "Tab", keyCode: 9 },
  Escape: { key: "Escape", code: "Escape", keyCode: 27 },
  Space: { key: " ", code: "Space", keyCode: 32, text: " " },
  " ": { key: " ", code: "Space", keyCode: 32, text: " " },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  Home: { key: "Home", code: "Home", keyCode: 36 },
  End: { key: "End", code: "End", keyCode: 35 },
  Backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
};

export function resolveChromeBinary() {
  if (process.env.MANGABA_CHROME_BIN && existsSync(process.env.MANGABA_CHROME_BIN)) {
    return { path: process.env.MANGABA_CHROME_BIN, kind: "env-override" };
  }

  const msPlaywrightDir = join(homedir(), "Library", "Caches", "ms-playwright");
  const preferredCft = join(
    msPlaywrightDir,
    "chromium-1243",
    "chrome-mac-arm64",
    "Google Chrome for Testing.app",
    "Contents",
    "MacOS",
    "Google Chrome for Testing",
  );
  if (existsSync(preferredCft)) {
    return { path: preferredCft, kind: "chrome-for-testing" };
  }

  if (existsSync(msPlaywrightDir)) {
    const dirs = readdirSync(msPlaywrightDir)
      .filter((d) => d.startsWith("chromium-"))
      .sort()
      .reverse();
    for (const dir of dirs) {
      for (const arch of ["chrome-mac-arm64", "chrome-mac-x64"]) {
        const candidate = join(
          msPlaywrightDir,
          dir,
          arch,
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing",
        );
        if (existsSync(candidate)) {
          return { path: candidate, kind: "chrome-for-testing" };
        }
      }
    }
  }

  const systemChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (existsSync(systemChrome)) {
    return { path: systemChrome, kind: "system-chrome" };
  }

  throw new Error(
    "No Chrome/Chromium binary found. Checked MANGABA_CHROME_BIN, ~/Library/Caches/ms-playwright, and /Applications/Google Chrome.app.",
  );
}

class CdpPipeConnection {
  constructor(proc) {
    this.proc = proc;
    this.tx = proc.stdio[3];
    this.rx = proc.stdio[4];
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.buffer = Buffer.alloc(0);
    this.closed = false;

    this.rx.on("data", (chunk) => this.#onData(chunk));
    this.rx.on("close", () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) {
        reject(new Error("CDP pipe closed"));
      }
      this.pending.clear();
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
    return () => this.listeners.get(method)?.delete(fn);
  }

  send(method, params = {}, sessionId = undefined) {
    if (this.closed) return Promise.reject(new Error(`CDP connection closed before ${method}`));
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    const encoded = Buffer.from(`${JSON.stringify(payload)}\0`, "utf8");
    return new Promise((resolvePromise, rejectPromise) => {
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise, method });
      this.tx.write(encoded, (err) => {
        if (err) {
          this.pending.delete(id);
          rejectPromise(err);
        }
      });
    });
  }

  close() {
    this.closed = true;
    for (const { reject } of this.pending.values()) {
      reject(new Error("CDP pipe closed"));
    }
    this.pending.clear();
    try {
      this.tx.destroy();
    } catch {
      // ignore
    }
    try {
      this.rx.destroy();
    } catch {
      // ignore
    }
  }

  #onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    let idx = this.buffer.indexOf(0);
    while (idx !== -1) {
      const slice = this.buffer.subarray(0, idx).toString("utf8");
      this.buffer = this.buffer.subarray(idx + 1);
      if (slice.trim().length > 0) {
        let msg;
        try {
          msg = JSON.parse(slice);
        } catch {
          idx = this.buffer.indexOf(0);
          continue;
        }
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
            } else {
              entry.resolve(msg.result ?? {});
            }
          }
        } else if (msg.method) {
          const fns = this.listeners.get(msg.method);
          if (fns) {
            for (const fn of fns) {
              Promise.resolve(fn(msg.params ?? {}, msg.sessionId)).catch(() => {});
            }
          }
        }
      }
      idx = this.buffer.indexOf(0);
    }
  }
}

export class CdpPage {
  constructor(browser, sessionId, targetId) {
    this.browser = browser;
    this.cdp = browser.cdp;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.requests = [];
    this.consoleErrors = [];
    this.pageErrors = [];
    this.requestInterceptors = [];
    this.bindingHandlers = new Map();
    this._unsubscribers = [];
    this._activeWaitCancels = new Set();
    this.mockCoverPng = createValidPngBuffer({ width: 32, height: 32, rgba: [209, 122, 95, 255] });
    this.assetResolver = null;
    this.liveOrigin = process.env.MANGABA_E2E_LIVE_URL
      ? new URL(process.env.MANGABA_E2E_LIVE_URL).origin
      : null;
    this.defaultOrigin = process.env.MANGABA_E2E_LIVE_URL || "http://mangaba.local/";
    this.distDir = browser.distDir;
  }

  async init() {
    this._unsubscribers.push(
      this.cdp.on("Fetch.requestPaused", async (params, sid) => {
        if (sid && sid !== this.sessionId) return;
        await this.#handleFetchRequest(params);
      }),
    );

    this._unsubscribers.push(
      this.cdp.on("Runtime.consoleAPICalled", (params, sid) => {
        if (sid && sid !== this.sessionId) return;
        if (params.type === "error") {
          const text = (params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
          this.consoleErrors.push({ text, timestamp: Date.now() });
        }
      }),
    );

    this._unsubscribers.push(
      this.cdp.on("Runtime.exceptionThrown", (params, sid) => {
        if (sid && sid !== this.sessionId) return;
        const details = params.exceptionDetails || {};
        const message = details.exception?.description || details.text || "Uncaught exception";
        this.pageErrors.push({ message, timestamp: Date.now() });
      }),
    );

    this._unsubscribers.push(
      this.cdp.on("Runtime.bindingCalled", async (params, sid) => {
        if (sid && sid !== this.sessionId) return;
        const handler = this.bindingHandlers.get(params.name);
        if (handler) {
          await handler(params.payload);
        }
      }),
    );

    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("DOM.enable");
    await this.send("Network.enable");
    await this.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
    });
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  }

  send(method, params = {}) {
    return this.cdp.send(method, params, this.sessionId);
  }

  setAssetResolver(fn) {
    this.assetResolver = fn;
  }

  addRequestInterceptor(fn) {
    this.requestInterceptors.push(fn);
    return () => {
      const i = this.requestInterceptors.indexOf(fn);
      if (i !== -1) this.requestInterceptors.splice(i, 1);
    };
  }

  async addInitScript(source) {
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source });
  }

  async exposeBinding(name, handler) {
    this.bindingHandlers.set(name, handler);
    await this.send("Runtime.addBinding", { name });
  }

  getRequests() {
    return [...this.requests];
  }

  clearRequests() {
    this.requests = [];
  }

  getConsoleErrors() {
    return [...this.consoleErrors];
  }

  getPageErrors() {
    return [...this.pageErrors];
  }

  clearErrors() {
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async #handleFetchRequest(params) {
    const { requestId, request, resourceType } = params;
    const url = request.url;
    const record = {
      url,
      method: request.method,
      resourceType: resourceType || "Other",
      timestamp: Date.now(),
      action: "pending",
    };
    this.requests.push(record);

    const fulfill = async (status, headersObj, bodyBufOrStr) => {
      const bodyBuf = Buffer.isBuffer(bodyBufOrStr)
        ? bodyBufOrStr
        : Buffer.from(String(bodyBufOrStr ?? ""), "utf8");
      const responseHeaders = Object.entries(headersObj || {}).map(([name, value]) => ({
        name,
        value: String(value),
      }));
      await this.send("Fetch.fulfillRequest", {
        requestId,
        responseCode: status,
        responseHeaders,
        body: bodyBuf.toString("base64"),
      }).catch(() => {});
    };

    try {
      for (const interceptor of this.requestInterceptors) {
        const result = await interceptor({ url, method: request.method, resourceType });
        if (result) {
          if (result.fail) {
            record.action = "failed";
            await this.send("Fetch.failRequest", {
              requestId,
              errorReason: result.errorReason || "Failed",
            }).catch(() => {});
            return;
          }
          record.action = "intercepted";
          await fulfill(result.status ?? 200, result.headers ?? { "Content-Type": "application/octet-stream" }, result.body ?? "");
          return;
        }
      }

      if (url.startsWith("data:") || url.startsWith("blob:") || url === "about:blank") {
        record.action = "continued";
        await this.send("Fetch.continueRequest", { requestId }).catch(() => {});
        return;
      }

      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        record.action = "failed";
        await this.send("Fetch.failRequest", { requestId, errorReason: "InvalidURL" }).catch(() => {});
        return;
      }

      const isAppOrigin =
        parsed.origin === "http://mangaba.local" ||
        (this.liveOrigin && parsed.origin === this.liveOrigin);

      if (isAppOrigin) {
        if (parsed.pathname.startsWith("/__tauri_asset__/")) {
          const assetKey = decodeURIComponent(parsed.pathname.slice("/__tauri_asset__/".length));
          const resolved = this.assetResolver ? await this.assetResolver(assetKey) : null;
          if (resolved && resolved.body) {
            record.action = "tauri-asset";
            await fulfill(200, { "Content-Type": resolved.mime || "image/png" }, resolved.body);
            return;
          }
          record.action = "not-found";
          await fulfill(404, { "Content-Type": "text/plain" }, "Asset not found");
          return;
        }

        if (parsed.pathname.startsWith("/mock-covers/")) {
          const name = parsed.pathname.slice("/mock-covers/".length);
          if (name === "bright-bg.png" || name === "dark-bg.png") {
            const p = join(ASSETS_FIXTURE_DIR, name);
            if (existsSync(p) && statSync(p).isFile()) {
              record.action = "mock-cover";
              await fulfill(200, { "Content-Type": "image/png" }, readFileSync(p));
              return;
            }
          }
          record.action = "mock-cover";
          await fulfill(200, { "Content-Type": "image/png", "Cache-Control": "no-store" }, this.mockCoverPng);
          return;
        }

        if (this.liveOrigin && parsed.origin === this.liveOrigin) {
          record.action = "continued";
          await this.send("Fetch.continueRequest", { requestId }).catch(() => {});
          return;
        }

        const relPath = parsed.pathname === "/" ? "index.html" : parsed.pathname.replace(/^\/+/, "");
        const candidate = resolve(this.distDir, relPath);
        const withinDist = candidate === this.distDir || candidate.startsWith(this.distDir + sep);
        const isRegularFile = withinDist && existsSync(candidate) && statSync(candidate).isFile();
        if (!isRegularFile) {
          // SPA fallback for HTML navigation without extension
          const indexHtml = join(this.distDir, "index.html");
          if (!extname(relPath) && existsSync(indexHtml) && statSync(indexHtml).isFile()) {
            record.action = "dist-spa-fallback";
            await fulfill(200, { "Content-Type": "text/html; charset=utf-8" }, readFileSync(indexHtml));
            return;
          }
          record.action = "not-found";
          await fulfill(404, { "Content-Type": "text/plain" }, `Not found: ${relPath}`);
          return;
        }
        const mime = MIME_TYPES[extname(candidate).toLowerCase()] || "application/octet-stream";
        record.action = "dist-file";
        await fulfill(200, { "Content-Type": mime }, readFileSync(candidate));
        return;
      }

      if (
        parsed.hostname === "fonts.googleapis.com" ||
        parsed.hostname === "fonts.gstatic.com"
      ) {
        record.action = "offline-font-stub";
        const mime = parsed.hostname === "fonts.googleapis.com" ? "text/css; charset=utf-8" : "font/woff2";
        await fulfill(200, { "Content-Type": mime }, "");
        return;
      }

      // Block unmocked external network requests cleanly offline
      record.action = "blocked-external";
      await this.send("Fetch.failRequest", {
        requestId,
        errorReason: "BlockedByClient",
      }).catch(() => {});
    } catch {
      record.action = "error";
      await this.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {});
    }
  }

  async goto(url, { waitUntilLoad = true } = {}) {
    const targetUrl = url.startsWith("#")
      ? `${this.defaultOrigin}${url}`
      : url.startsWith("/")
        ? `${this.defaultOrigin.replace(/\/$/, "")}${url}`
        : url;

    const currentUrl = await this.evaluate(() => window.location.href).catch(() => "");
    // Same-document hash changes don't always fire Page.loadEventFired
    const isSameDocHashChange =
      Boolean(currentUrl) &&
      currentUrl.split("#")[0] === targetUrl.split("#")[0] &&
      targetUrl.includes("#");

    let waitHandle = null;
    if (waitUntilLoad && !isSameDocHashChange && targetUrl !== "about:blank") {
      waitHandle = this.#waitForEventHandle("Page.loadEventFired", 15000);
    }

    await this.send("Page.navigate", { url: targetUrl });
    if (waitHandle) {
      await waitHandle.promise.catch(() => {});
    }
    if (targetUrl !== "about:blank") {
      await this.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      ).catch(() => {});
    }
  }

  async reload() {
    const loadPromise = this.#waitForEvent("Page.loadEventFired", 15000);
    await this.send("Page.reload", { ignoreCache: false });
    await loadPromise.catch(() => {});
    await this.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    ).catch(() => {});
  }

  #waitForEventHandle(eventName, timeout = 10000) {
    let cancelFn = () => {};
    const promise = new Promise((resolvePromise, rejectPromise) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        off();
        this._activeWaitCancels.delete(cancelFn);
        rejectPromise(new Error(`Timeout waiting for CDP event ${eventName}`));
      }, timeout);
      const off = this.cdp.on(eventName, (params, sid) => {
        if (sid && sid !== this.sessionId) return;
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        this._activeWaitCancels.delete(cancelFn);
        resolvePromise(params);
      });
      cancelFn = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        off();
        this._activeWaitCancels.delete(cancelFn);
        resolvePromise(null);
      };
      this._activeWaitCancels.add(cancelFn);
    });
    return { promise, cancel: cancelFn };
  }

  #waitForEvent(eventName, timeout = 10000) {
    return this.#waitForEventHandle(eventName, timeout).promise;
  }

  async evaluate(fn, arg) {
    const serializedArg = arg === undefined ? "undefined" : JSON.stringify(arg);
    const expression =
      typeof fn === "function"
        ? `(${fn.toString()})(${serializedArg})`
        : String(fn);
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "Runtime.evaluate failed";
      throw new Error(desc);
    }
    return res.result ? res.result.value : undefined;
  }

  async waitForFunction(fn, arg, { timeout = 8000, interval = 50 } = {}) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const ok = await this.evaluate(fn, arg);
      if (ok) return ok;
      await new Promise((r) => setTimeout(r, interval));
    }
    throw new Error(`waitForFunction timed out after ${timeout}ms`);
  }

  async waitForSelector(selector, { timeout = 8000, visible = true } = {}) {
    await this.waitForFunction(
      ({ sel, reqVisible }) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        if (!reqVisible) return true;
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      },
      { sel: selector, reqVisible: visible },
      { timeout },
    );
  }

  async getBoundingBox(selector) {
    return this.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, left: r.left, right: r.right, bottom: r.bottom };
    }, selector);
  }

  async getComputedStyle(selector, props = []) {
    return this.evaluate(
      ({ sel, propList }) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        const out = {};
        const keys = propList.length ? propList : ["color", "backgroundColor", "backdropFilter", "transitionDuration", "animationDuration"];
        for (const p of keys) {
          out[p] = cs[p] ?? cs.getPropertyValue(p);
        }
        return out;
      },
      { sel: selector, propList: props },
    );
  }

  async click(selector) {
    await this.waitForSelector(selector, { visible: true });
    const box = await this.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector);
    if (!box) throw new Error(`Element not found for click: ${selector}`);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  }

  async selectOption(selector, value) {
    await this.waitForSelector(selector, { visible: true });
    await this.evaluate(
      ({ sel, val }) => {
        const el = document.querySelector(sel);
        if (!el) throw new Error(`Element not found for selectOption: ${sel}`);
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { sel: selector, val: String(value) },
    );
  }

  async fill(selector, value) {
    await this.waitForSelector(selector, { visible: true });
    await this.evaluate(
      ({ sel, val }) => {
        const el = document.querySelector(sel);
        if (!el) throw new Error(`Element not found for fill: ${sel}`);
        el.focus();
        const proto = el.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement.prototype
          : el.tagName === "SELECT"
            ? window.HTMLSelectElement.prototype
            : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { sel: selector, val: String(value) },
    );
  }

  async press(key) {
    const def = KEY_DEFS[key] || {
      key,
      code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
      keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
      text: key.length === 1 ? key : undefined,
    };
    const isAboutBlank = await this.evaluate(() => window.location.href === "about:blank").catch(
      () => false,
    );
    if (isAboutBlank) {
      await this.evaluate(
        (d) => {
          const target = document.activeElement || document.body || document;
          const init = {
            key: d.key,
            code: d.code,
            keyCode: d.keyCode,
            which: d.keyCode,
            bubbles: true,
            cancelable: true,
          };
          target.dispatchEvent(new KeyboardEvent("keydown", init));
          target.dispatchEvent(new KeyboardEvent("keyup", init));
        },
        def,
      );
      return;
    }

    await this.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
    });
    if (def.text) {
      await this.send("Input.dispatchKeyEvent", {
        type: "char",
        text: def.text,
        key: def.key,
        code: def.code,
      });
    }
    await this.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode,
    });
  }

  async dragAndDrop(srcSelector, dstSelector) {
    await this.waitForSelector(srcSelector, { visible: true });
    await this.waitForSelector(dstSelector, { visible: true });
    const coords = await this.evaluate(
      ({ s1, s2 }) => {
        const a = document.querySelector(s1);
        const b = document.querySelector(s2);
        if (!a || !b) return null;
        a.scrollIntoView({ block: "center", behavior: "instant" });
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return {
          sx: ra.left + ra.width / 2,
          sy: ra.top + ra.height / 2,
          dx: rb.left + rb.width / 2,
          dy: rb.top + rb.height / 2,
        };
      },
      { s1: srcSelector, s2: dstSelector },
    );
    if (!coords) throw new Error(`dragAndDrop selector missing: ${srcSelector} -> ${dstSelector}`);
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: coords.sx, y: coords.sy });
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: coords.sx, y: coords.sy, button: "left", clickCount: 1 });
    const steps = 6;
    for (let i = 1; i <= steps; i += 1) {
      const mx = coords.sx + ((coords.dx - coords.sx) * i) / steps;
      const my = coords.sy + ((coords.dy - coords.sy) * i) / steps;
      await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: mx, y: my, button: "left" });
    }
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: coords.dx, y: coords.dy, button: "left", clickCount: 1 });
  }

  async setViewportSize({ width, height, isMobile = false, hasTouch = false, deviceScaleFactor = 1 }) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor,
      mobile: Boolean(isMobile),
    });
    await this.send("Emulation.setTouchEmulationEnabled", {
      enabled: Boolean(hasTouch),
    });
  }

  async emulateMedia({ reducedMotion, colorScheme } = {}) {
    const features = [];
    if (reducedMotion !== undefined) {
      features.push({ name: "prefers-reduced-motion", value: reducedMotion });
    }
    if (colorScheme !== undefined) {
      features.push({ name: "prefers-color-scheme", value: colorScheme });
    }
    await this.send("Emulation.setEmulatedMedia", { features });
  }

  async captureScreenshot() {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    return Buffer.from(res.data, "base64");
  }

  async close() {
    for (const cancel of Array.from(this._activeWaitCancels)) cancel();
    this._activeWaitCancels.clear();
    for (const unsub of this._unsubscribers) unsub();
    this._unsubscribers = [];
    this.bindingHandlers.clear();
    if (this.targetId) {
      await this.cdp.send("Target.closeTarget", { targetId: this.targetId }).catch(() => {});
    }
  }
}

export class CdpBrowser {
  constructor({ chromePath, chromeKind, proc, cdp, userDataDir, distDir }) {
    this.chromePath = chromePath;
    this.chromeKind = chromeKind;
    this.proc = proc;
    this.cdp = cdp;
    this.userDataDir = userDataDir;
    this.distDir = resolve(distDir);
    this.closed = false;
  }

  static async launch({ distDir = DEFAULT_DIST_DIR } = {}) {
    const bin = resolveChromeBinary();
    const userDataDir = mkdtempSync(join(tmpdir(), "mangaba-e2e-chrome-"));
    const args = [
      "--remote-debugging-pipe",
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ];
    const proc = spawn(bin.path, args, {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
    });
    const cdp = new CdpPipeConnection(proc);
    const browser = new CdpBrowser({
      chromePath: bin.path,
      chromeKind: bin.kind,
      proc,
      cdp,
      userDataDir,
      distDir,
    });

    const cleanupOnExit = () => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
      try {
        rmSync(userDataDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    };
    process.once("exit", cleanupOnExit);
    browser._cleanupOnExit = cleanupOnExit;

    try {
      // Verify pipe responds cleanly
      await cdp.send("Target.getTargets");
      return browser;
    } catch (err) {
      await browser.close().catch(() => {});
      throw err;
    }
  }

  async newPage() {
    const created = await this.cdp.send("Target.createTarget", { url: "about:blank" });
    const targetId = created.targetId;
    const { sessionId } = await this.cdp.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = new CdpPage(this, sessionId, targetId);
    await page.init();
    return page;
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    if (this._cleanupOnExit) {
      process.removeListener("exit", this._cleanupOnExit);
    }
    try {
      await Promise.race([
        this.cdp.send("Browser.close"),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    } catch {
      // ignore
    }
    this.cdp.close();
    if (this.proc.exitCode === null) {
      this.proc.kill("SIGKILL");
    }
    this.proc.unref?.();
    try {
      rmSync(this.userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // ignore
    }
  }
}
