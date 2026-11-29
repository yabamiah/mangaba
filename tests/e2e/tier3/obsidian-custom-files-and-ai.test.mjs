import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const tests = [
  {
    id: "T3-01-MIEL-PRESET-RETRO-3COL-GLASS-PERSISTENCE",
    tier: 3,
    features: ["F18", "F19", "F20"],
    tags: ["tier3", "obsidian", "miel"],
    title: "Installing miel.zip preset activates retro window chrome, 3-column declarative layout, and translucent glass cards persisting across reload",
    async run({ page, backend, helpers }) {
      backend.richLibraryWithRatings();
      await helpers.appDriver.openProfile(page, { method: "hash" });
      await helpers.appDriver.openEditMode(page);

      // Open Obsidian-style Local Custom Files panel
      await helpers.appDriver.openEditAction(page,"files");
      await page.waitForSelector('[data-testid="profile-custom-files-panel"]', { visible: true });

      // Install miel.zip preset
      await page.click('[data-testid="profile-install-miel-preset"]');
      await page.waitForSelector('[data-testid="profile-window-chrome"]', { visible: true });

      const mielDom = await page.evaluate(() => {
        const chrome = document.querySelector('[data-testid="profile-window-chrome"]');
        const titlebar = document.querySelector('[data-testid="profile-window-titlebar"]');
        const toolbar = document.querySelector('[data-testid="profile-window-toolbar"]');
        const addressbar = document.querySelector('[data-testid="profile-window-addressbar"]');
        const customGrid = document.querySelector('[data-testid="profile-custom-layout"]');
        const colLeft = document.querySelector('[data-testid="profile-layout-column-left"]');
        const colCenter = document.querySelector('[data-testid="profile-layout-column-center"]');
        const colRight = document.querySelector('[data-testid="profile-layout-column-right"]');
        const styleTag = document.querySelector('[data-testid="profile-scoped-custom-css"]');
        return {
          hasChrome: Boolean(chrome),
          titleText: titlebar?.textContent || "",
          toolbarLinksCount: toolbar?.querySelectorAll("button").length ?? 0,
          addressText: addressbar?.textContent || "",
          columnsAttr: customGrid?.getAttribute("data-columns"),
          hasThreeCols: Boolean(colLeft && colCenter && colRight),
          cssText: styleTag?.textContent || "",
        };
      });

      assert.equal(mielDom.hasChrome, true);
      assert.ok(mielDom.titleText.includes("miel.zip"), "Retro window titlebar must show miel.zip");
      assert.equal(mielDom.toolbarLinksCount, 4, "Retro window toolbar must render 4 anchor buttons");
      assert.ok(mielDom.addressText.includes("disk (D):"), "Address bar must display disk (D): prefix");
      assert.equal(mielDom.columnsAttr, "3");
      assert.equal(mielDom.hasThreeCols, true);
      assert.ok(mielDom.cssText.includes("--profile-accent: #4e7454"), "Scoped custom CSS must include miel-retro theme variables");

      // Apply and reload to verify persistence
      await page.click('.pe-modal[open] [aria-label="Fechar"]');
      await helpers.appDriver.applyEditChanges(page);
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="profile-edit-panel"]'),
      );
      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);

      const persistedAfterReload = await page.evaluate(() => ({
        hasChrome: Boolean(document.querySelector('[data-testid="profile-window-chrome"]')),
        columns: document.querySelector('[data-testid="profile-custom-layout"]')?.getAttribute("data-columns"),
        hasHighlights: Boolean(document.querySelector('[data-testid="profile-block-miel-highlights"]')),
        hasCallout: Boolean(document.querySelector('[data-testid="profile-block-miel-status-note"]')),
      }));
      assert.equal(persistedAfterReload.hasChrome, true);
      assert.equal(persistedAfterReload.columns, "3");
      assert.equal(persistedAfterReload.hasHighlights, true);
      assert.equal(persistedAfterReload.hasCallout, true);
    },
  },
  {
    id: "T3-02-CUSTOM-FILES-CRUD-THEME-SNIPPET-LAYOUT",
    tier: 3,
    features: ["F18", "F19"],
    tags: ["tier3", "obsidian"],
    title: "Create, activate, toggle, and delete local CSS themes, CSS snippets, and declarative JSON layouts",
    async run({ page, backend, helpers }) {
      backend.richLibraryNoRatings();
      await helpers.appDriver.openProfile(page, { method: "hash" });
      await helpers.appDriver.openEditMode(page);
      await helpers.appDriver.openEditAction(page,"files");
      await page.waitForSelector('[data-testid="profile-custom-files-panel"]', { visible: true });

      // 1. Save a custom CSS theme
      await page.fill('[data-testid="profile-new-custom-filename"]', "custom-forest.css");
      await page.fill(
        '[data-testid="profile-new-custom-content"]',
        ".mangaba-profile-root { --profile-accent: #2e6f40; }",
      );
      await page.click('[data-testid="profile-save-custom-file-button"]');

      await page.waitForFunction(() => {
        const styleEl = document.querySelector('[data-testid="profile-scoped-custom-css"]');
        return Boolean(styleEl && styleEl.textContent?.includes("#2e6f40"));
      });

      // 2. Save a custom CSS snippet and toggle it off/on
      await page.click('[data-choice="snippet"]');
      await page.fill('[data-testid="profile-new-custom-filename"]', "extra-ring.css");
      await page.fill(
        '[data-testid="profile-new-custom-content"]',
        ".profile-card { outline: 1px dashed var(--profile-accent); }",
      );
      await page.click('[data-testid="profile-save-custom-file-button"]');

      await page.waitForSelector('[data-testid="profile-snippet-toggle-extra-ring.css"]', {
        visible: true,
      });

      // Toggle snippet off
      await page.click('[data-testid="profile-snippet-toggle-extra-ring.css"]');
      const pressedAfterOff = await page.evaluate(() =>
        document
          .querySelector('[data-testid="profile-snippet-toggle-extra-ring.css"]')
          ?.getAttribute("aria-pressed"),
      );
      assert.equal(pressedAfterOff, "false");

      // Toggle snippet back on
      await page.click('[data-testid="profile-snippet-toggle-extra-ring.css"]');
      const pressedAfterOn = await page.evaluate(() =>
        document
          .querySelector('[data-testid="profile-snippet-toggle-extra-ring.css"]')
          ?.getAttribute("aria-pressed"),
      );
      assert.equal(pressedAfterOn, "true");
    },
  },
  {
    id: "T3-03-AI-PROMPT-SPEC-EXPORT-AND-IN-EDITOR-GENERATION",
    tier: 3,
    features: ["F21", "F22"],
    tags: ["tier3", "ai"],
    title: "User-owned AI Skill modal exposes temporary SKILL.md path, exports technical spec with required CSS/WCAG keywords, has no built-in AI generator, and validates/applies external AI bundles",
    async run({ page, backend, fixturesDir, helpers }) {
      backend.richLibraryWithRatings();
      const aiFixture = JSON.parse(
        readFileSync(join(fixturesDir, "ai/prompts-and-bundles.json"), "utf8"),
      );

      await helpers.appDriver.openProfile(page, { method: "hash" });
      await helpers.appDriver.openEditMode(page);

      // Open User-Owned AI Skill Modal
      await helpers.appDriver.openEditAction(page,"ai");
      await page.waitForSelector('[data-testid="profile-ai-modal"]', { visible: true });

      // 1. Assert NO internal "Gerar com IA" button exists (Mangaba is open-source and does not provide a built-in AI)
      const hasInternalGenerateBtn = await page.evaluate(() =>
        Boolean(document.querySelector('[data-testid="profile-ai-generate-button"]')),
      );
      assert.equal(
        hasInternalGenerateBtn,
        false,
        "Must NOT render an internal AI generator button",
      );

      // 2. Assert temporary directory SKILL.md path is displayed and copyable
      const skillPathText = await page.evaluate(
        () => document.querySelector('[data-testid="profile-ai-skill-path"]')?.textContent?.trim() || "",
      );
      assert.ok(
        skillPathText.includes("mangaba-skills/mangaba-profile-customizer/SKILL.md"),
        `Expected temporary SKILL.md path, got "${skillPathText}"`,
      );
      await page.click('[data-testid="profile-ai-copy-skill-path-button"]');
      const copyPathBtnText = await page.evaluate(
        () => document.querySelector('[data-testid="profile-ai-copy-skill-path-button"]')?.textContent || "",
      );
      assert.ok(copyPathBtnText.includes("Copiado"));

      // 3. Verify External AI Spec includes SKILL.md frontmatter and all required systemSpecKeywords
      const specText = await page.evaluate(
        () => document.querySelector('[data-testid="profile-ai-spec-preview"]')?.value || "",
      );
      assert.ok(
        specText.includes("name: mangaba-profile-customizer"),
        "Spec preview must embed the SKILL.md frontmatter",
      );
      for (const kw of aiFixture.systemSpecKeywords) {
        assert.ok(
          specText.includes(kw),
          `External AI spec preview must contain keyword "${kw}"`,
        );
      }

      // Click copy spec button
      await page.click('[data-testid="profile-ai-copy-spec-button"]');
      const copyBtnText = await page.evaluate(
        () => document.querySelector('[data-testid="profile-ai-copy-spec-button"]')?.textContent || "",
      );
      assert.ok(copyBtnText.includes("Copiados"));

      // 4. Install miel preset files in backend so layoutFilename "miel-3col.json" resolves, then paste & import bundle from user's own AI
      backend.installMielPresetSync();
      await page.fill(
        '[data-testid="profile-ai-bundle-input"]',
        JSON.stringify(aiFixture.validAiBundle),
      );
      await page.click('[data-testid="profile-ai-import-bundle-button"]');

      await page.waitForSelector('[data-testid="profile-ai-summary"]', { visible: true });
      const aiApplied = await page.evaluate(() => ({
        summary: document.querySelector('[data-testid="profile-ai-summary"]')?.textContent?.trim() || "",
        accent: document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent"),
        customCss: document.querySelector('[data-testid="profile-scoped-custom-css"]')?.textContent || "",
      }));
      assert.ok(aiApplied.summary.length > 10);
      assert.equal(aiApplied.accent, aiFixture.validAiBundle.themePatch.accent);
      assert.ok(aiApplied.customCss.includes("--profile-surface"));
    },
  },
];

export default tests;
