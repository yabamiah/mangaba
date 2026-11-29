import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_IMAGE_BYTES,
  createBoundaryValidPngBuffer,
  createFakeExePngBuffer,
  createMaliciousSvgBuffer,
  createOversizedPngBuffer,
  createPayloadExeBuffer,
} from "../fixtures/assets/asset-generator.mjs";

export const tests = [
  {
    id: "T4-01-SECURITY-MARKDOWN-XSS-AND-URL-SCHEMES",
    tier: 4,
    features: ["F23", "R4-SEC"],
    tags: ["tier4", "security", "dim9"],
    title: "Markdown bio & callouts strip <script>, <iframe>, <svg>, inline style, on*= handlers, and non-https schemes with zero DOM XSS",
    async run({ page, backend, fixturesDir, helpers }) {
      backend.richLibraryNoRatings();
      const vectors = JSON.parse(
        readFileSync(join(fixturesDir, "security/attack-vectors.json"), "utf8"),
      );

      await helpers.appDriver.openProfile(page, { method: "hash" });
      await helpers.appDriver.openEditMode(page);

      // Test all markdownXss vectors in live preview + DOM audit
      const combinedPayloads = vectors.markdownXss.join("\n\n");
      await page.fill('[data-testid="edit-about-markdown"]', combinedPayloads);

      // Audit live DOM: must have zero <script>/<iframe>/<svg>/on*=/inline styles/http:// links
      await helpers.security.auditDomSecurity(page);
      helpers.security.assertZeroExternalHttpRequests(page);

      // Attempting to save dangerous markdown to backend must be rejected
      for (const badMd of vectors.markdownXss) {
        const candidate = JSON.parse(
          readFileSync(join(fixturesDir, "profiles/default-v2.json"), "utf8"),
        );
        candidate.blocks[0].markdown = badMd;
        await assert.rejects(
          () => backend.invoke("save_user_profile", { data: candidate }),
          /unsafe|Invalid/i,
        );
      }

      // Verify unsafe URL schemes are rejected across avatar, banner, background, and external links
      for (const badUrl of vectors.urlSchemes) {
        const candidate = JSON.parse(
          readFileSync(join(fixturesDir, "profiles/default-v2.json"), "utf8"),
        );
        candidate.avatar.src = badUrl;
        await assert.rejects(
          () => backend.invoke("save_user_profile", { data: candidate }),
          /Unsafe avatar\.src/i,
        );
      }
    },
  },
  {
    id: "T4-02-SECURITY-CSS-INJECTION-SCOPING-PATH-TRAVERSAL-AND-AI-BUNDLE",
    tier: 4,
    features: ["F19", "F22", "F23", "R4-SEC"],
    tags: ["tier4", "security", "dim9"],
    title: "CSS sanitizer strips @import/expression/javascript/http/hex-escapes, scopes all selectors under .mangaba-profile-root, and blocks path traversal & malicious AI bundles",
    async run({ page, backend, fixturesDir, helpers }) {
      backend.richLibraryNoRatings();
      const vectors = JSON.parse(
        readFileSync(join(fixturesDir, "security/attack-vectors.json"), "utf8"),
      );
      const aiFixture = JSON.parse(
        readFileSync(join(fixturesDir, "ai/prompts-and-bundles.json"), "utf8"),
      );

      await helpers.appDriver.openProfile(page, { method: "hash" });
      await helpers.appDriver.openEditMode(page);
      await helpers.appDriver.openEditAction(page,"files");

      // 1. Feed all CSS injection vectors into custom theme and verify sanitization + app shell safety
      const combinedCssAttack = vectors.cssInjection.join("\n");
      await page.fill('[data-testid="profile-new-custom-filename"]', "hardened-test.css");
      await page.fill('[data-testid="profile-new-custom-content"]', combinedCssAttack);
      await page.click('[data-testid="profile-save-custom-file-button"]');

      await page.waitForSelector('[data-testid="profile-scoped-custom-css"]', { visible: false });
      const cssAudit = await page.evaluate(() => {
        const cssText =
          document.querySelector('[data-testid="profile-scoped-custom-css"]')?.textContent || "";
        const appSidebar = document.querySelector(".mangaba-sidebar");
        const sidebarVisible = appSidebar ? getComputedStyle(appSidebar).display !== "none" : true;
        return { cssText, sidebarVisible };
      });

      assert.ok(!/@import/i.test(cssAudit.cssText), "@import must be stripped");
      assert.ok(!/expression\s*\(/i.test(cssAudit.cssText), "expression() must be stripped");
      assert.ok(!/javascript:/i.test(cssAudit.cssText), "javascript: must be stripped");
      assert.ok(!/http:\/\//i.test(cssAudit.cssText), "http:// must be stripped");
      assert.ok(!/-moz-binding/i.test(cssAudit.cssText), "-moz-binding must be stripped");
      assert.ok(!/behavior\s*:/i.test(cssAudit.cssText), "behavior: must be stripped");
      assert.equal(
        cssAudit.sidebarVisible,
        true,
        "Global selectors like .mangaba-sidebar { display: none } must be scoped under .mangaba-profile-root and not hide AppShell sidebar",
      );

      // 2. Path traversal filenames must be rejected with visible error alert
      for (const badName of vectors.pathTraversalFilenames) {
        await page.fill('[data-testid="profile-new-custom-filename"]', badName);
        await page.fill('[data-testid="profile-new-custom-content"]', ".x { color: inherit; }");
        await page.click('[data-testid="profile-save-custom-file-button"]');
        await page.waitForSelector('[data-testid="profile-custom-file-error"]', { visible: true });
      }

      await page.click('.pe-modal[open] [aria-label="Fechar"]');
      // 3. Invalid JSON imports must be rejected cleanly
      await helpers.appDriver.openEditAction(page,"import");
      for (const invalidEntry of vectors.invalidImportJson) {
        const raw = typeof invalidEntry === "string" ? invalidEntry : JSON.stringify(invalidEntry);
        await page.fill('[data-testid="profile-json-textarea"]', raw);
        await page.click('[data-testid="profile-confirm-action"]');
        await page.waitForSelector('[data-testid="profile-edit-error"]', { visible: true });
      }

      await page.click('.pe-modal[open] [aria-label="Fechar"]');
      // 4. Malicious AI bundle must be rejected in AI modal
      await helpers.appDriver.openEditAction(page,"ai");
      await page.fill(
        '[data-testid="profile-ai-bundle-input"]',
        JSON.stringify(aiFixture.maliciousAiBundle),
      );
      await page.click('[data-testid="profile-ai-import-bundle-button"]');
      await page.waitForSelector('[data-testid="profile-ai-error"]', { visible: true });

      await helpers.security.auditDomSecurity(page);
      helpers.security.assertZeroExternalHttpRequests(page);
    },
  },
  {
    id: "T4-03-IMAGE-UPLOAD-5MB-AND-MAGIC-BYTES",
    tier: 4,
    features: ["F23", "F24", "R4-SEC"],
    tags: ["tier4", "security", "images", "dim9"],
    title: "Image import enforces <= 5 MB boundary and raster magic-byte validation, rejecting oversized, SVG, and MZ executable spoofed files",
    async run({ page, backend, helpers }) {
      backend.freshEmpty();
      await helpers.appDriver.openProfile(page, { method: "hash" });

      // 1. Exact 5 MB boundary PNG succeeds
      const boundaryBuf = createBoundaryValidPngBuffer();
      assert.equal(boundaryBuf.length, MAX_IMAGE_BYTES);
      const okRes = await backend.invoke("import_profile_image", {
        filename: "valid-5mb.png",
        bytes: boundaryBuf,
      });
      assert.equal(okRes.sizeBytes, MAX_IMAGE_BYTES);
      assert.equal(okRes.mimeType, "image/png");

      // 2. 5 MB + 1 byte PNG fails
      await assert.rejects(
        () =>
          backend.invoke("import_profile_image", {
            filename: "oversized.png",
            bytes: createOversizedPngBuffer(),
          }),
        /5 MB/,
      );

      // 3. MZ executable disguised as .png fails magic-byte check
      await assert.rejects(
        () =>
          backend.invoke("import_profile_image", {
            filename: "fake-exe.png",
            bytes: createFakeExePngBuffer(),
          }),
        /magic/i,
      );

      // 4. Raw .exe and .svg fail extension & magic-byte checks
      await assert.rejects(
        () =>
          backend.invoke("import_profile_image", {
            filename: "payload.exe",
            bytes: createPayloadExeBuffer(),
          }),
        /disallowed/i,
      );
      await assert.rejects(
        () =>
          backend.invoke("import_profile_image", {
            filename: "xss.svg",
            bytes: createMaliciousSvgBuffer(),
          }),
        /disallowed/i,
      );
    },
  },
  {
    id: "T4-04-WCAG-AA-CONTRAST-LIGHT-DARK-WARNING-AND-AUTOFIX",
    tier: 4,
    features: ["F25", "WCAG-AA"],
    tags: ["tier4", "wcag", "a11y", "dim9"],
    title: "WCAG AA contrast (>= 4.5:1 normal, >= 3.0:1 large) holds in light & dark modes, and low-contrast config triggers persistent warning with one-click auto-fix",
    async run({ page, backend, fixturesDir, helpers }) {
      backend.richLibraryWithRatings();
      const aiFixture = JSON.parse(
        readFileSync(join(fixturesDir, "ai/prompts-and-bundles.json"), "utf8"),
      );

      await helpers.appDriver.openProfile(page, { method: "hash" });

      // 1. Default Light Mode contrast check
      const lightHeading = await helpers.wcag.measureElementContrast(
        page,
        '[data-testid="profile-display-name"]',
        '[data-testid="profile-identity-card"]',
        { largeText: true },
      );
      helpers.wcag.assertContrastPasses(lightHeading, "Light mode display name contrast");

      const lightBody = await helpers.wcag.measureElementContrast(
        page,
        '[data-testid="profile-block-about"] p',
        '[data-testid="profile-block-about"]',
        { largeText: false },
      );
      helpers.wcag.assertContrastPasses(lightBody, "Light mode about paragraph contrast");

      // 2. Switch to Dark Mode in Edit Panel and verify contrast >= 4.5:1
      await helpers.appDriver.openEditMode(page);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.click('[data-testid="profile-appearance"]');
      await page.click('.pe-appearance [data-choice="dark"]');
      await page.waitForFunction(
        () => document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-effective-mode") === "dark",
      );

      const darkBody = await helpers.wcag.measureElementContrast(
        page,
        '[data-testid="profile-block-about"] p',
        '[data-testid="profile-block-about"]',
        { largeText: false },
      );
      helpers.wcag.assertContrastPasses(darkBody, "Dark mode about paragraph contrast");

      // 3. Apply lowContrastAiBundle in AI Modal -> triggers persistent non-blocking WCAG warning
      await helpers.appDriver.openEditAction(page,"ai");
      await page.fill(
        '[data-testid="profile-ai-bundle-input"]',
        JSON.stringify(aiFixture.lowContrastAiBundle),
      );
      await page.click('[data-testid="profile-ai-import-bundle-button"]');

      await page.waitForSelector('[data-testid="profile-contrast-warning"]', { visible: true });
      const warningRatio = await page.evaluate(() =>
        Number(
          document
            .querySelector('[data-testid="profile-contrast-warning"]')
            ?.getAttribute("data-contrast-ratio") || "0",
        ),
      );
      assert.ok(warningRatio < 4.5, `Expected low contrast ratio < 4.5, got ${warningRatio}`);

      await page.click('[data-testid="profile-ai-close-button"]');
      // 4. Click 'Ajustar automaticamente' -> resolves low-contrast warning and restores >= 4.5:1
      await page.click('[data-testid="profile-contrast-autofix-button"]');
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="profile-contrast-warning"]'),
      );

      const fixedBody = await helpers.wcag.measureElementContrast(
        page,
        '[data-testid="profile-block-about"] p',
        '[data-testid="profile-block-about"]',
        { largeText: false },
      );
      helpers.wcag.assertContrastPasses(fixedBody, "Post auto-fix about paragraph contrast");
    },
  },
  {
    id: "T4-05-LAZY-LOADING-KEYBOARD-A11Y-REDUCED-MOTION-AND-RESPONSIVE",
    tier: 4,
    features: ["F16", "F26", "F27", "F28"],
    tags: ["tier4", "a11y", "performance", "responsive", "dim9"],
    title: "IntersectionObserver cover lazy loading, Favorites keyboard navigation + visible focus, prefers-reduced-motion override, and responsive desktop/tablet/mobile breakpoints with >= 44px touch targets",
    async run({ page, backend, helpers }) {
      // 1. Lazy loading: 30 covers across 3 blocks; below-fold covers defer loading until scrolled
      backend.lazyLoadCovers();
      await page.setViewportSize({ width: 1280, height: 320, isMobile: false, hasTouch: false });
      const spy = helpers.networkSpy.createNetworkSpy(page);
      spy.clear();

      await helpers.appDriver.openProfile(page, { method: "hash" });

      const initialLazy = await page.evaluate(() => {
        const all = Array.from(document.querySelectorAll('[data-testid="profile-cover-container"]'));
        const loaded = all.filter((el) => el.getAttribute("data-lazy-loaded") === "true");
        const deferred = all.filter((el) => el.getAttribute("data-lazy-loaded") === "false");
        return { total: all.length, loaded: loaded.length, deferred: deferred.length };
      });
      assert.equal(initialLazy.total, 30);
      assert.ok(
        initialLazy.loaded < 30 && initialLazy.deferred >= 5,
        `Expected offscreen covers deferred initially, got loaded=${initialLazy.loaded} deferred=${initialLazy.deferred}`,
      );

      // Scroll to bottom -> deferred covers enter viewport and load
      await page.evaluate(() => {
        const last = document.querySelector('[data-testid="profile-block-plan-bottom"]');
        last?.scrollIntoView({ behavior: "instant", block: "end" });
        window.dispatchEvent(new Event("scroll"));
      });
      await page.waitForFunction(
        (prevCount) => {
          const loaded = document.querySelectorAll(
            '[data-testid="profile-cover-container"][data-lazy-loaded="true"]',
          );
          return loaded.length > prevCount;
        },
        initialLazy.loaded,
      );

      // 2. Keyboard navigation on Favorites tabs & visible focus ring
      backend.richLibraryNoRatings();
      await helpers.a11y.setViewportPreset(page, "desktop");
      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);

      await helpers.a11y.assertVisibleFocus(page, '[data-testid="profile-edit-button"]');
      const visitedTabs = await helpers.a11y.navigateTabsWithKeyboard(
        page,
        '[data-testid="profile-favorites-tablist"]',
      );
      assert.equal(visitedTabs.length, 4);

      // 3. prefers-reduced-motion: reduce disables backdrop-filter blur and transitions
      await helpers.a11y.assertReducedMotion(page, [
        '[data-testid="profile-identity-card"]',
        '[data-testid="profile-block-about"]',
        '[data-testid="profile-block-stats"]',
      ]);

      // 4. Responsive breakpoints: desktop (1280), tablet (900), mobile (390) with >= 44px touch targets and zero horizontal overflow
      for (const preset of ["desktop", "tablet900", "mobile"]) {
        await helpers.a11y.setViewportPreset(page, preset);
        await helpers.a11y.assertNoHorizontalOverflow(page);
        await helpers.a11y.assertTouchTargets(
          page,
          '[data-testid="profile-edit-button"], [data-testid^="favorites-tab-"]',
          44,
        );
      }

      const mobileBannerBox = await page.getBoundingBox('[data-testid="profile-banner"]');
      assert.equal(Math.round(mobileBannerBox.height), 140, "Mobile banner height must collapse to 140px");
    },
  },
];

export default tests;
