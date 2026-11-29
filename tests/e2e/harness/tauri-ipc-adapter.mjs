export function buildTauriInitScript({
  uiLanguage = "pt-br",
  mode = "mock",
} = {}) {
  return `
(() => {
  try {
    window.localStorage.setItem("mangaba.uiLanguage", ${JSON.stringify(uiLanguage)});
  } catch (_) {}

  window.__mangabaOpenExternalCalls = [];
  const origOpen = window.open;
  window.open = function(url, target, features) {
    window.__mangabaOpenExternalCalls.push({
      url: String(url || ""),
      target: target || null,
      features: features || null,
      timestamp: Date.now()
    });
    return null;
  };

  let nextCallbackId = 1;
  const callbacks = new Map();
  const pendingIpc = new Map();
  let nextIpcId = 1;

  window.__mangabaIpcResolve = function(id, ok, payload) {
    const entry = pendingIpc.get(id);
    if (!entry) return;
    pendingIpc.delete(id);
    if (ok) {
      entry.resolve(payload);
    } else {
      entry.reject(new Error(typeof payload === "string" ? payload : JSON.stringify(payload)));
    }
  };

  function transformCallback(callback, once) {
    const id = nextCallbackId++;
    callbacks.set(id, function(data) {
      if (once) callbacks.delete(id);
      if (typeof callback === "function") return callback(data);
    });
    return id;
  }

  function unregisterCallback(id) {
    callbacks.delete(id);
  }

  function convertFileSrc(filePath, protocol) {
    if (!filePath) return "";
    const str = String(filePath);
    if (
      str.startsWith("data:") ||
      str.startsWith("https://") ||
      str.startsWith("http://mangaba.local/") ||
      str.startsWith("/mock-covers/")
    ) {
      return str;
    }
    const clean = str.replace(/^asset:\\/\\//, "");
    const base =
      window.location.origin &&
      window.location.origin !== "null" &&
      window.location.origin !== "about:blank"
        ? window.location.origin
        : "http://mangaba.local";
    return base + "/__tauri_asset__/" + encodeURIComponent(clean);
  }

  function invokeMock(cmd, args) {
    return new Promise((resolve, reject) => {
      const id = nextIpcId++;
      pendingIpc.set(id, { resolve, reject });
      if (typeof window.__mangabaIpcBridge !== "function") {
        pendingIpc.delete(id);
        reject(new Error("__mangabaIpcBridge binding unavailable"));
        return;
      }
      window.__mangabaIpcBridge(JSON.stringify({ id, cmd, args: args ?? {} }));
    });
  }

  const mode = ${JSON.stringify(mode)};
  const existing = window.__TAURI_INTERNALS__;

  if (mode === "spy" && existing && typeof existing.invoke === "function") {
    const origInvoke = existing.invoke.bind(existing);
    existing.invoke = function(cmd, args, options) {
      if (typeof window.__mangabaIpcBridge === "function") {
        try {
          window.__mangabaIpcBridge(JSON.stringify({ id: 0, spyOnly: true, cmd, args: args ?? {} }));
        } catch (_) {}
      }
      return origInvoke(cmd, args, options);
    };
    window.isTauri = true;
    return;
  }

  window.isTauri = true;
  window.__TAURI_INTERNALS__ = {
    invoke: invokeMock,
    transformCallback,
    unregisterCallback,
    convertFileSrc,
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" }
    }
  };
})();
`;
}

export async function attachTauriIpcAdapter(
  page,
  backend,
  {
    uiLanguage = "pt-br",
    mode = process.env.MANGABA_E2E_IPC_MODE || "mock",
  } = {},
) {
  const spyCalls = [];
  page.setAssetResolver((key) => backend.resolveAssetByKey(key));

  await page.exposeBinding("__mangabaIpcBridge", async (rawPayload) => {
    let req;
    try {
      req = JSON.parse(rawPayload);
    } catch {
      return;
    }
    if (req.spyOnly) {
      spyCalls.push({ cmd: req.cmd, args: req.args, timestamp: Date.now() });
      return;
    }
    try {
      const result = await backend.invoke(req.cmd, req.args);
      await page.evaluate(
        ({ id, payload }) => window.__mangabaIpcResolve(id, true, payload),
        { id: req.id, payload: result === undefined ? null : result },
      );
    } catch (err) {
      await page.evaluate(
        ({ id, msg }) => window.__mangabaIpcResolve(id, false, msg),
        { id: req.id, msg: err instanceof Error ? err.message : String(err) },
      );
    }
  });

  await page.addInitScript(buildTauriInitScript({ uiLanguage, mode }));

  return {
    mode,
    getCalls() {
      return mode === "spy" ? [...spyCalls] : [...backend.callLog];
    },
    clearCalls() {
      spyCalls.length = 0;
      backend.callLog.length = 0;
    },
  };
}
