import assert from "node:assert/strict";

export function parseCssDurationMs(durationValue) {
  const raw = String(durationValue ?? "0s").trim();
  if (!raw || raw.toLowerCase() === "none") return 0;
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  let maxMs = 0;
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower.endsWith("ms")) {
      maxMs = Math.max(maxMs, parseFloat(lower) || 0);
    } else if (lower.endsWith("s")) {
      maxMs = Math.max(maxMs, (parseFloat(lower) || 0) * 1000);
    }
  }
  return maxMs;
}

export async function navigateTabsWithKeyboard(page, tablistSelector = '[role="tablist"]') {
  await page.waitForSelector(tablistSelector, { visible: true });
  const init = await page.evaluate((sel) => {
    const list = document.querySelector(sel);
    if (!list) return { count: 0, focusedFirst: false };
    const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
    if (tabs.length === 0) return { count: 0, focusedFirst: false };
    tabs[0].focus();
    return { count: tabs.length, focusedFirst: document.activeElement === tabs[0] };
  }, tablistSelector);

  const tabCount = init.count;
  assert.ok(tabCount >= 2, `Expected >= 2 tabs inside ${tablistSelector}, found ${tabCount}`);
  assert.ok(init.focusedFirst, `First tab inside ${tablistSelector} failed to receive focus`);

  const visited = [];
  for (let i = 0; i < tabCount; i += 1) {
    if (i > 0) {
      await page.press("ArrowRight");
      await page.press("Enter");
    }
    const state = await page.evaluate((sel) => {
      const list = document.querySelector(sel);
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      const active = document.activeElement;
      const selected = tabs.find((t) => t.getAttribute("aria-selected") === "true");
      const controlsId = selected?.getAttribute("aria-controls");
      const panel = controlsId
        ? document.getElementById(controlsId)
        : document.querySelector('[role="tabpanel"]:not([hidden])');
      return {
        activeIndex: tabs.indexOf(active),
        activeText: active?.textContent?.trim() || "",
        selectedText: selected?.textContent?.trim() || "",
        selectedIndex: tabs.indexOf(selected),
        panelVisible: Boolean(panel && getComputedStyle(panel).display !== "none"),
      };
    }, tablistSelector);

    assert.equal(
      state.activeIndex,
      i,
      `Expected focus on tab index ${i} after ArrowRight, got ${state.activeIndex} ("${state.activeText}")`,
    );
    assert.equal(
      state.selectedIndex,
      i,
      `Expected aria-selected="true" on tab index ${i} after Enter, got ${state.selectedIndex} ("${state.selectedText}")`,
    );
    assert.ok(state.panelVisible, `Expected visible role="tabpanel" for tab "${state.selectedText}"`);
    visited.push(state);
  }

  // Verify ArrowLeft returns to previous tab (tabCount - 2)
  await page.press("ArrowLeft");
  await page.press("Enter");
  const afterLeft = await page.evaluate((sel) => {
    const tabs = Array.from(document.querySelectorAll(`${sel} [role="tab"]`));
    return {
      activeIndex: tabs.indexOf(document.activeElement),
      selectedIndex: tabs.findIndex((t) => t.getAttribute("aria-selected") === "true"),
    };
  }, tablistSelector);
  assert.equal(
    afterLeft.activeIndex,
    tabCount - 2,
    `Expected focus on tab index ${tabCount - 2} after ArrowLeft, got ${afterLeft.activeIndex}`,
  );
  assert.equal(
    afterLeft.selectedIndex,
    tabCount - 2,
    `Expected aria-selected="true" on tab index ${tabCount - 2} after ArrowLeft + Enter, got ${afterLeft.selectedIndex}`,
  );

  return visited;
}

export async function assertVisibleFocus(page, selector) {
  await page.waitForSelector(selector, { visible: true });
  const focusInfo = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Selector not found: ${sel}`);
    el.focus();
    const cs = getComputedStyle(el);
    return {
      isFocused: document.activeElement === el,
      outlineStyle: cs.outlineStyle,
      outlineWidth: parseFloat(cs.outlineWidth) || 0,
      boxShadow: cs.boxShadow,
    };
  }, selector);

  assert.ok(focusInfo.isFocused, `Element ${selector} failed to receive focus`);
  const hasOutline = focusInfo.outlineStyle !== "none" && focusInfo.outlineWidth > 0;
  const hasRing = Boolean(focusInfo.boxShadow && focusInfo.boxShadow !== "none");
  assert.ok(
    hasOutline || hasRing,
    `Element ${selector} lacks visible focus indicator (outline=${focusInfo.outlineStyle} ${focusInfo.outlineWidth}px, boxShadow=${focusInfo.boxShadow})`,
  );
  return focusInfo;
}

export async function assertReducedMotion(page, selectors = []) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

  const results = await page.evaluate((selList) => {
    const targets = selList.length
      ? selList.flatMap((s) => Array.from(document.querySelectorAll(s)))
      : Array.from(document.querySelectorAll(".mangaba-profile-root .profile-card, .mangaba-profile-root .glass, .mangaba-profile-root .glass-subtle"));

    return targets.map((el) => {
      const cs = getComputedStyle(el);
      return {
        tag: el.tagName.toLowerCase(),
        className: el.className,
        backdropFilter: cs.backdropFilter || "none",
        webkitBackdropFilter: cs.webkitBackdropFilter || cs.getPropertyValue("-webkit-backdrop-filter") || "none",
        transitionDuration: cs.transitionDuration || "0s",
        animationDuration: cs.animationDuration || "0s",
      };
    });
  }, selectors);

  assert.ok(results.length > 0, "assertReducedMotion found no matching elements to verify");
  for (const item of results) {
    assert.equal(item.backdropFilter, "none", `backdrop-filter not disabled on ${item.className}: ${item.backdropFilter}`);
    assert.ok(
      item.webkitBackdropFilter === "none" || item.webkitBackdropFilter === "",
      `-webkit-backdrop-filter not disabled on ${item.className}: ${item.webkitBackdropFilter}`,
    );
    const tMs = parseCssDurationMs(item.transitionDuration);
    const aMs = parseCssDurationMs(item.animationDuration);
    assert.ok(tMs <= 1, `transition-duration not disabled on ${item.className}: ${item.transitionDuration}`);
    assert.ok(aMs <= 1, `animation-duration not disabled on ${item.className}: ${item.animationDuration}`);
  }
  return results;
}

export const VIEWPORT_PRESETS = {
  desktop: { width: 1280, height: 800, isMobile: false, hasTouch: false },
  tablet900: { width: 900, height: 800, isMobile: false, hasTouch: false },
  tablet: { width: 768, height: 1024, isMobile: true, hasTouch: true },
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
};

export async function setViewportPreset(page, presetName = "desktop") {
  const preset = VIEWPORT_PRESETS[presetName];
  if (!preset) {
    throw new Error(`Unknown viewport preset: ${presetName}. Valid: ${Object.keys(VIEWPORT_PRESETS).join(", ")}`);
  }
  await page.setViewportSize(preset);
  await page.evaluate(
    () =>
      new Promise((r) => {
        if (window.location.href === "about:blank") {
          setTimeout(r, 0);
        } else {
          requestAnimationFrame(() => requestAnimationFrame(r));
        }
      }),
  );
  return preset;
}

export async function assertTouchTargets(page, selector, minSize = 44) {
  const boxes = await page.evaluate((sel) => {
    return Array.from(document.querySelectorAll(sel))
      .filter((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      })
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40),
          width: r.width,
          height: r.height,
        };
      });
  }, selector);

  assert.ok(boxes.length > 0, `assertTouchTargets found no visible elements for: ${selector}`);
  const violations = boxes.filter((b) => b.width < minSize || b.height < minSize);
  assert.equal(
    violations.length,
    0,
    `Touch target(s) smaller than ${minSize}x${minSize}px: ${JSON.stringify(violations)}`,
  );
  return boxes;
}

export async function assertNoHorizontalOverflow(page) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.clientWidth + 1,
    `Horizontal overflow detected: scrollWidth=${dims.scrollWidth} > clientWidth=${dims.clientWidth}`,
  );
}
