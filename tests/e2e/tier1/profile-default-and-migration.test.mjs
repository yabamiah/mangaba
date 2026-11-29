import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const tests = [
  {
    id: "T1-01-DEFAULT-PROFILE-V2-EMPTY-LIBRARY",
    tier: 1,
    features: ["F01", "F02", "F03", "F04", "F05"],
    tags: ["tier1", "smoke"],
    title: "Fresh database initializes default Profile v2 with empty library states and 'Dados locais' chip",
    async run({ page, backend, ipc, fixturesDir, helpers }) {
      backend.freshEmpty();
      const expectedDefault = JSON.parse(
        readFileSync(join(fixturesDir, "profiles/default-v2.json"), "utf8"),
      );

      await helpers.appDriver.openProfile(page, { method: "hash" });

      // Verify root data attributes match default v2
      const rootMeta = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="profile-root"]');
        if (!root) return null;
        return {
          themeMode: root.getAttribute("data-theme-mode"),
          effectiveMode: root.getAttribute("data-effective-mode"),
          radius: root.getAttribute("data-radius"),
          font: root.getAttribute("data-font"),
          accent: root.getAttribute("data-accent"),
        };
      });
      assert.ok(rootMeta, "profile-root must be rendered");
      assert.equal(rootMeta.themeMode, expectedDefault.theme.mode);
      assert.equal(rootMeta.radius, expectedDefault.theme.radius);
      assert.equal(rootMeta.font, expectedDefault.theme.font);
      assert.equal(rootMeta.accent, expectedDefault.theme.accent);

      // Verify IPC calls for profile + showcase data
      const calls = ipc.getCalls().map((c) => c.cmd);
      assert.ok(calls.includes("get_user_profile"), "Must invoke get_user_profile");
      assert.ok(calls.includes("get_profile_showcase_data"), "Must invoke get_profile_showcase_data");

      // Verify sidebar identity & avatar initials fallback
      const sidebarState = await page.evaluate(() => {
        const avatar = document.querySelector('[data-testid="profile-avatar"]');
        const initials = document.querySelector('[data-testid="profile-avatar-initials"]')?.textContent?.trim();
        const name = document.querySelector('[data-testid="profile-display-name"]')?.textContent?.trim();
        const handle = document.querySelector('[data-testid="profile-handle"]')?.textContent?.trim();
        const status = document.querySelector('[data-testid="profile-status-pill"]')?.textContent?.trim();
        return {
          hasImage: avatar?.getAttribute("data-has-image"),
          initials,
          name,
          handle,
          status,
        };
      });
      assert.equal(sidebarState.hasImage, "false");
      assert.equal(sidebarState.initials, "LM");
      assert.equal(sidebarState.name, "Leitor Mangaba");
      assert.equal(sidebarState.handle, "@Leitor Mangaba");
      assert.ok(sidebarState.status.includes("Lendo no Mangaba"));

      // Verify all 5 default blocks render in order: about, reading, completed, stats, favorites
      const blockIds = await page.evaluate(() => {
        const col = document.querySelector('[data-testid="profile-blocks-column"]');
        if (!col) return [];
        return Array.from(col.children).map((el) => el.getAttribute("data-block-id") || el.id);
      });
      assert.deepEqual(blockIds, ["about", "reading", "completed", "stats", "favorites"]);

      // Verify empty state in 'reading' mangaGrid with CTA
      const readingEmpty = await page.evaluate(() => {
        const emptyBox = document.querySelector('[data-testid="manga-grid-empty-reading"]');
        const cta = document.querySelector('[data-testid="manga-grid-empty-cta-reading"]');
        return {
          text: emptyBox?.textContent || "",
          ctaText: cta?.textContent?.trim() || "",
        };
      });
      assert.ok(
        readingEmpty.text.includes("Nada em andamento. Procure um mangá para começar"),
        `Expected reading empty copy, got: ${readingEmpty.text}`,
      );
      assert.equal(readingEmpty.ctaText, "Explorar mangás");

      // Verify meanScore is hidden when library has no ratings
      const hasMeanScoreEl = await page.evaluate(() =>
        Boolean(document.querySelector('[data-testid="stats-mean-score"]')),
      );
      assert.equal(hasMeanScoreEl, false, "stats-mean-score must be hidden when meanScore is null");

      // Verify footer source chip says 'Dados locais'
      const chipInfo = await page.evaluate(() => {
        const footer = document.querySelector('[data-testid="profile-source-footer"]');
        const chip = document.querySelector('[data-testid="profile-source-chip"]');
        return {
          syncState: footer?.getAttribute("data-sync-state"),
          chipText: chip?.textContent?.trim() || "",
        };
      });
      assert.equal(chipInfo.syncState, "local");
      assert.equal(chipInfo.chipText, "Dados locais");
    },
  },
  {
    id: "T1-02-RICH-LIBRARY-NO-RATINGS-HIDES-MEAN-SCORE",
    tier: 1,
    features: ["F04", "F06", "F07"],
    tags: ["tier1"],
    title: "Rich local library without user ratings renders manga grids, stats, 3 recent updates, and hides meanScore",
    async run({ page, backend, helpers }) {
      backend.richLibraryNoRatings();
      await helpers.appDriver.openProfile(page, { method: "nav" });

      const statsInfo = await page.evaluate(() => {
        const totalText = document.querySelector('[data-testid="stats-total-entries"]')?.textContent?.trim() || "";
        const meanScoreEl = document.querySelector('[data-testid="stats-mean-score"]');
        const chaptersText = document.querySelector('[data-testid="stats-chapters"]')?.textContent || "";
        const volumesText = document.querySelector('[data-testid="stats-volumes"]')?.textContent || "";
        const daysText = document.querySelector('[data-testid="stats-days"]')?.textContent || "";
        const recentItems = document.querySelectorAll('[data-testid^="stats-recent-update-"]');
        const readingCards = document.querySelectorAll('[data-testid="manga-grid-items-reading"] [data-manga-id]');
        const completedCards = document.querySelectorAll('[data-testid="manga-grid-items-completed"] [data-manga-id]');
        return {
          totalText,
          hasMeanScore: Boolean(meanScoreEl),
          chaptersText,
          volumesText,
          daysText,
          recentCount: recentItems.length,
          readingCount: readingCards.length,
          completedCount: completedCards.length,
        };
      });

      assert.ok(statsInfo.totalText.includes("28"), `Expected total 28 entries, got ${statsInfo.totalText}`);
      assert.equal(statsInfo.hasMeanScore, false, "meanScore must be hidden when no ratings exist");
      assert.ok(statsInfo.daysText.includes("est."), "Days stat must indicate estimated reading time");
      assert.equal(statsInfo.recentCount, 3, "Recent updates must be capped at 3 items");
      assert.equal(statsInfo.readingCount, 10, "Reading grid limit=10 should display 10 manga cards");
      assert.equal(statsInfo.completedCount, 5, "Completed grid limit=5 should display 5 manga cards");
    },
  },
  {
    id: "T1-03-RICH-LIBRARY-WITH-RATINGS-SHOWS-MEAN-SCORE",
    tier: 1,
    features: ["F06", "F08"],
    tags: ["tier1"],
    title: "Rich local library with user ratings computes and displays meanScore (9.0) and card stars",
    async run({ page, backend, helpers }) {
      backend.richLibraryWithRatings();
      await helpers.appDriver.openProfile(page, { method: "hash" });

      const ratingState = await page.evaluate(() => {
        const meanScoreEl = document.querySelector('[data-testid="stats-mean-score"]');
        const cardsWithStars = Array.from(
          document.querySelectorAll('[data-testid^="profile-manga-card-"]'),
        ).filter((el) => (el.textContent || "").includes("★"));
        return {
          meanScoreText: meanScoreEl?.textContent || "",
          starredCardsCount: cardsWithStars.length,
        };
      });

      assert.ok(
        ratingState.meanScoreText.includes("Nota média") && ratingState.meanScoreText.includes("9.0"),
        `Expected Nota média 9.0, got: ${ratingState.meanScoreText}`,
      );
      assert.ok(ratingState.starredCardsCount > 0, "Rated manga cards should display ★ score badge");
    },
  },
  {
    id: "T1-04-V1-TO-V2-MIGRATION-LEGACY-AND-MULTI-GRID",
    tier: 1,
    features: ["F01", "F09"],
    tags: ["tier1", "migration"],
    title: "Automatic v1 -> v2 profile migration preserves user data and deterministically fills block id, visible, and avatar",
    async run({ page, backend, fixturesDir, helpers }) {
      // Part A: Legacy v1 profile with string avatar and blocks without id/visible
      backend.v1LegacySeed();
      const expectedLegacy = JSON.parse(
        readFileSync(join(fixturesDir, "profiles/v1-legacy-expected-v2.json"), "utf8"),
      );

      await helpers.appDriver.openProfile(page, { method: "hash" });

      const persistedLegacy = backend.userProfileRow.data;
      assert.deepEqual(persistedLegacy, expectedLegacy);

      const uiLegacy = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="profile-root"]');
        const avatar = document.querySelector('[data-testid="profile-avatar"]');
        const blocks = Array.from(
          document.querySelectorAll('[data-testid="profile-blocks-column"] > *'),
        ).map((el) => el.getAttribute("data-block-id") || el.id);
        return {
          accent: root?.getAttribute("data-accent"),
          mode: root?.getAttribute("data-theme-mode"),
          radius: root?.getAttribute("data-radius"),
          font: root?.getAttribute("data-font"),
          avatarHasImg: avatar?.getAttribute("data-has-image"),
          blocks,
        };
      });

      assert.equal(uiLegacy.accent, expectedLegacy.theme.accent);
      assert.equal(uiLegacy.mode, expectedLegacy.theme.mode);
      assert.equal(uiLegacy.radius, expectedLegacy.theme.radius);
      assert.equal(uiLegacy.font, expectedLegacy.theme.font);
      assert.equal(uiLegacy.avatarHasImg, "true");
      assert.deepEqual(uiLegacy.blocks, expectedLegacy.blocks.filter((b) => b.visible).map((b) => b.id));

      // Part B: Multi-grid v1 profile with duplicate mangaGrid sources gets deterministic unique IDs
      backend.v1MultiGridSeed();
      const expectedMulti = JSON.parse(
        readFileSync(join(fixturesDir, "profiles/v1-multi-grid-expected-v2.json"), "utf8"),
      );

      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);

      assert.deepEqual(backend.userProfileRow.data, expectedMulti);
      const renderedMultiIds = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="profile-blocks-column"] > *')).map(
          (el) => el.getAttribute("data-block-id") || el.id,
        ),
      );
      assert.deepEqual(
        renderedMultiIds,
        expectedMulti.blocks.filter((b) => b.visible).map((b) => b.id),
      );
    },
  },
];

export default tests;
