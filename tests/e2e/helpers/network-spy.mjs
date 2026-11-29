import assert from "node:assert/strict";

function matchesUrlTarget(url, target, { exact = false } = {}) {
  if (!exact) {
    return url.includes(target);
  }
  if (url === target) return true;
  try {
    const parsed = new URL(url);
    if (parsed.pathname === target) return true;
    const base = parsed.pathname.split("/").pop();
    return base === target;
  } catch {
    return false;
  }
}

export function createNetworkSpy(page) {
  return {
    getRequests() {
      return page.getRequests();
    },
    clear() {
      page.clearRequests();
    },
    getImageRequests() {
      return page
        .getRequests()
        .filter(
          (r) =>
            r.resourceType === "Image" ||
            /\.(png|jpe?g|webp|gif|avif|svg)(\?[^#]*)?(#.*)?$/i.test(r.url),
        );
    },
    getRequestedUrls() {
      return page.getRequests().map((r) => r.url);
    },
    wasRequested(urlOrPattern, options = {}) {
      return page.getRequests().some((r) => matchesUrlTarget(r.url, urlOrPattern, options));
    },
  };
}

export async function assertLazyLoading(
  page,
  {
    offscreenUrls = [],
    scrollTargetSelector,
    waitMsAfterScroll = 400,
    exact = false,
  },
) {
  assert.ok(offscreenUrls.length > 0, "assertLazyLoading requires non-empty offscreenUrls");
  const initialRequests = page.getRequests().map((r) => r.url);
  const prematurelyFetched = offscreenUrls.filter((part) =>
    initialRequests.some((url) => matchesUrlTarget(url, part, { exact })),
  );
  assert.equal(
    prematurelyFetched.length,
    0,
    `Offscreen covers fetched eagerly before scroll: ${prematurelyFetched.join(", ")}`,
  );

  await page.evaluate((sel) => {
    const target = sel ? document.querySelector(sel) : null;
    if (target) {
      target.scrollIntoView({ behavior: "instant", block: "center" });
    } else {
      window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" });
    }
  }, scrollTargetSelector);

  await page.waitForFunction(
    (expectedParts) => {
      const imgs = Array.from(document.querySelectorAll("img"));
      return expectedParts.every((part) =>
        imgs.some((img) => {
          const src = img.getAttribute("src") || img.currentSrc || "";
          return src.includes(part);
        }),
      );
    },
    offscreenUrls,
    { timeout: 6000 },
  ).catch(() => {});

  await new Promise((r) => setTimeout(r, waitMsAfterScroll));
  const afterRequests = page.getRequests().map((r) => r.url);
  const loadedAfterScroll = offscreenUrls.filter((part) =>
    afterRequests.some((url) => matchesUrlTarget(url, part, { exact })),
  );
  assert.equal(
    loadedAfterScroll.length,
    offscreenUrls.length,
    `Expected all offscreen covers to load after scroll; missing: ${offscreenUrls
      .filter((p) => !loadedAfterScroll.includes(p))
      .join(", ")}`,
  );
}
