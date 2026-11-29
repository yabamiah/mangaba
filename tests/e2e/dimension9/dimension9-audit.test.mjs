import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const tests = [
  {
    id: "DIM9-01-SECTION-9-AND-10-COMPREHENSIVE-AUDIT",
    tier: "dim9",
    features: [
      "DIM9-SCHEMA-V2",
      "DIM9-MIGRATION",
      "DIM9-MEANSCORE",
      "DIM9-ACHIEVEMENTS",
      "DIM9-MANGADEX-CHIP",
      "DIM9-OBSIDIAN-MIEL",
      "DIM9-AI-CUSTOMIZATION",
      "DIM9-SECURITY-R4",
      "DIM9-WCAG-AA",
      "DIM9-A11Y-RESPONSIVE",
    ],
    tags: ["dim9", "dimension9", "audit"],
    title: "Dimension 9 Full Checklist Verification (PDF Section 9.2 & Section 10 Acceptance Criteria)",
    async run({ page, backend, fixturesDir, helpers }) {
      // 1. Fresh DB default v2 & empty states
      backend.freshEmpty();
      await helpers.appDriver.openProfile(page, { method: "hash" });

      const freshCheck = await page.evaluate(() => ({
        accent: document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent"),
        chip: document.querySelector('[data-testid="profile-source-chip"]')?.textContent?.trim(),
        emptyCta: document.querySelector('[data-testid="manga-grid-empty-cta-reading"]')?.textContent?.trim(),
        hasMeanScore: Boolean(document.querySelector('[data-testid="stats-mean-score"]')),
      }));
      assert.equal(freshCheck.accent, "#d17a5f");
      assert.equal(freshCheck.chip, "Dados locais");
      assert.equal(freshCheck.emptyCta, "Explorar mangás");
      assert.equal(freshCheck.hasMeanScore, false);

      // 2. Rich library with ratings + MangaDex sync
      backend.mangaDexConnected({ synced: true });
      const ratings = JSON.parse(
        readFileSync(join(fixturesDir, "library/rich-local-with-ratings.json"), "utf8"),
      ).scores;
      for (const [mangaId, score] of Object.entries(ratings)) {
        await backend.invoke("set_manga_user_score", { mangaId, score });
      }

      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);

      const syncedCheck = await page.evaluate(() => ({
        chip: document.querySelector('[data-testid="profile-source-chip"]')?.textContent?.trim(),
        hasMeanScore: Boolean(document.querySelector('[data-testid="stats-mean-score"]')),
        recentUpdatesCount: document.querySelectorAll('[data-testid^="stats-recent-update-"]').length,
        unlockedAchievements: document.querySelectorAll(
          '[data-testid^="achievement-"][data-unlocked="true"]',
        ).length,
      }));
      assert.equal(syncedCheck.chip, "Sincronizado com MangaDex");
      assert.equal(syncedCheck.hasMeanScore, true);
      assert.equal(syncedCheck.recentUpdatesCount, 3);
      assert.ok(syncedCheck.unlockedAchievements >= 5);

      // 3. Obsidian-style miel.zip 3-column preset + WCAG AA + security audit
      backend.mielCustomSeed();
      await helpers.a11y.setViewportPreset(page, "desktop");
      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);

      const mielAudit = await page.evaluate(() => ({
        hasWindowChrome: Boolean(document.querySelector('[data-testid="profile-window-chrome"]')),
        columns: document.querySelector('[data-testid="profile-custom-layout"]')?.getAttribute("data-columns"),
      }));
      assert.equal(mielAudit.hasWindowChrome, true);
      assert.equal(mielAudit.columns, "3");

      const mielContrast = await helpers.wcag.measureElementContrast(
        page,
        '[data-testid="profile-block-about"] p',
        '[data-testid="profile-block-about"]',
        { largeText: false },
      );
      helpers.wcag.assertContrastPasses(mielContrast, "miel.zip 3-column theme WCAG AA contrast");

      // 4. User-owned AI Skill flow (temporary SKILL.md + spec export + external bundle import, no built-in AI generator)
      const aiFixture = JSON.parse(
        readFileSync(join(fixturesDir, "ai/prompts-and-bundles.json"), "utf8"),
      );
      await helpers.appDriver.openEditMode(page);
      await helpers.appDriver.openEditAction(page,"ai");
      await page.waitForSelector('[data-testid="profile-ai-modal"]', { visible: true });

      const aiModalAudit = await page.evaluate(() => ({
        hasInternalGenerateBtn: Boolean(
          document.querySelector('[data-testid="profile-ai-generate-button"]'),
        ),
        skillPath:
          document.querySelector('[data-testid="profile-ai-skill-path"]')?.textContent?.trim() || "",
        specText: document.querySelector('[data-testid="profile-ai-spec-preview"]')?.value || "",
      }));
      assert.equal(aiModalAudit.hasInternalGenerateBtn, false);
      assert.ok(aiModalAudit.skillPath.includes("mangaba-skills/mangaba-profile-customizer/SKILL.md"));
      for (const kw of aiFixture.systemSpecKeywords) {
        assert.ok(aiModalAudit.specText.includes(kw), `Missing spec keyword: ${kw}`);
      }

      await page.fill(
        '[data-testid="profile-ai-bundle-input"]',
        JSON.stringify(aiFixture.validAiBundle),
      );
      await page.click('[data-testid="profile-ai-import-bundle-button"]');
      await page.waitForSelector('[data-testid="profile-ai-summary"]', { visible: true });

      await helpers.security.auditDomSecurity(page);
      helpers.security.assertZeroExternalHttpRequests(page);
      await helpers.a11y.assertNoHorizontalOverflow(page);

      // Ensure zero uncaught page errors
      assert.equal(
        page.getPageErrors().length,
        0,
        `Unexpected page errors: ${JSON.stringify(page.getPageErrors())}`,
      );
    },
  },
];

export default tests;
