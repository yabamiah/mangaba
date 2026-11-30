import assert from "node:assert/strict";
import { resolve } from "node:path";
import { CdpBrowser } from "./e2e/harness/cdp-browser.mjs";
import {
  assertNoHorizontalOverflow,
  assertTouchTargets,
  navigateTabsWithKeyboard,
} from "./e2e/helpers/a11y-assertions.mjs";

const DIST_DIR = resolve(import.meta.dirname, "../dist");

function makeDiscoverInitScript({ scenario }) {
  return `
    (() => {
      localStorage.setItem("mangaba.uiLanguage", "pt-br");
      window.__DISCOVER_SCENARIO__ = ${JSON.stringify(scenario)};
      window.__IPC_LOG__ = [];
      window.__FAIL_CONTROL__ = {
        failTagsOnce: ${Boolean(scenario.failTagsOnce)},
        failCatalogOnce: ${Boolean(scenario.failCatalogOnce)},
        failNextPageOnce: ${Boolean(scenario.failNextPageOnce)},
      };

      if (${Boolean(scenario.isAndroid)}) {
        Object.defineProperty(navigator, "userAgent", {
          get: () => "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36",
          configurable: true,
        });
      }

      const TAGS = [
        { id: "tag-fantasy", name_en: "Fantasy", group: "genre" },
        { id: "tag-adventure", name_en: "Adventure", group: "genre" },
        { id: "tag-drama", name_en: "Drama", group: "genre" },
        { id: "tag-action", name_en: "Action", group: "genre" },
        { id: "tag-theme-isekai", name_en: "Reincarnation", group: "theme" },
      ];

      function makeItem(id, title, { cover = "/mock-covers/bright-bg.png", followed = false, tags = ["Fantasy"] } = {}) {
        return {
          id,
          title,
          description: "Descrição de " + title,
          author: "Autor Teste",
          cover_art_id: cover ? "cov-" + id : null,
          cover_filename: cover ? "cover.jpg" : null,
          cover_url: cover,
          status: "ongoing",
          original_language: "ja",
          followed,
          tags,
        };
      }

      const POP_PAGE_1 = Array.from({ length: 24 }, (_, idx) =>
        makeItem(
          "pop-" + (idx + 1),
          idx === 0
            ? "Obra Popular Com Um Título Extremamente Longo Para Validar Quebra Em Duas Linhas Sem Estourar"
            : "Popular Obra " + (idx + 1),
          { cover: idx === 1 ? null : "/mock-covers/bright-bg.png" }
        )
      );
      const POP_PAGE_2 = Array.from({ length: 6 }, (_, idx) =>
        makeItem("pop-p2-" + (idx + 1), "Popular Página 2 Obra " + (idx + 1))
      );

      const NEW_PAGE_1 = Array.from({ length: 24 }, (_, idx) =>
        makeItem("new-" + (idx + 1), "Nova Obra " + (idx + 1))
      );
      const UPD_PAGE_1 = Array.from({ length: 24 }, (_, idx) =>
        makeItem("upd-" + (idx + 1), "Atualizada Obra " + (idx + 1))
      );

      const FANTASY_CANDIDATES = [
        makeItem("saved-1", "Obra Já Salva 1", { followed: true, tags: ["Fantasy"] }),
        makeItem("rec-f-1", "Fantasia Sugerida 1", { tags: ["Fantasy"] }),
        makeItem("rec-shared", "Sugestão Duplicada Entre Gêneros", { tags: ["Fantasy", "Adventure"] }),
        makeItem("rec-f-2", "Fantasia Sugerida 2", { tags: ["Fantasy"] }),
        makeItem("rec-f-3", "Fantasia Sugerida 3", { tags: ["Fantasy"] }),
        makeItem("rec-f-4", "Fantasia Sugerida 4", { tags: ["Fantasy"] }),
      ];

      const ADVENTURE_CANDIDATES = [
        makeItem("rec-shared", "Sugestão Duplicada Entre Gêneros", { tags: ["Fantasy", "Adventure"] }),
        makeItem("rec-a-1", "Aventura Sugerida 1", { tags: ["Adventure"] }),
        makeItem("rec-a-2", "Aventura Sugerida 2", { tags: ["Adventure"] }),
        makeItem("rec-a-3", "Aventura Sugerida 3", { tags: ["Adventure"] }),
        makeItem("rec-a-4", "Aventura Sugerida 4", { tags: ["Adventure"] }),
      ];

      function makeFollowed(id, title, tags) {
        return {
          manga: {
            ...makeItem(id, title, { followed: true, tags }),
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
            mal_id: null,
            mal_score: null,
            mal_status: null,
          },
          preferred_language: "pt-br",
          unread_count: 0,
          last_checked_at: null,
          notify_enabled: true,
          unread_chapters: null,
          category_ids: [],
        };
      }

      const LIBRARY_MODE = ${JSON.stringify(scenario.libraryMode || "populated")};
      const FOLLOWED =
        LIBRARY_MODE === "empty"
          ? []
          : LIBRARY_MODE === "unmatched"
            ? [makeFollowed("saved-u1", "Salva Sem Gênero", ["UnknownTagOnly", "Reincarnation"])]
            : [
                makeFollowed("saved-1", "Salva 1", ["Fantasy", "Adventure"]),
                makeFollowed("saved-2", "Salva 2", ["Fantasy", "Drama"]),
                makeFollowed("saved-3", "Salva 3", ["Fantasy", "Adventure"]),
              ];

      window.__TAURI_INTERNALS__ = {
        invoke: async (command, args = {}) => {
          window.__IPC_LOG__.push({ command, args });
          switch (command) {
            case "get_settings":
              if (window.__settingsGate) await window.__settingsGate;
              if (window.__settingsFail) throw new Error("settings unavailable");
              return {
                default_language: ${JSON.stringify(scenario.language || "pt-br")},
                update_interval_minutes: 60,
                content_ratings: window.__ratings ?? ${JSON.stringify(scenario.contentRatings || ["safe", "suggestive"])},
                user_agent: "Mangaba-Test/1.0",
                theme: ${JSON.stringify(scenario.theme || "light")},
                reader_mode: "scroll",
                reader_layout: "single",
                reader_fit: "auto",
                chapters_hide_read: false,
              };
            case "get_user_profile":
              return {
                profile: {
                  schemaVersion: 2,
                  theme: { accent: "#d17a5f", mode: "light", radius: "lg", font: "sans", background: { type: "color", value: "#faf6f0", image: null, overlay: 0.35, blur: 0 } },
                  banner: { type: "gradient", src: null, position: "center 30%", manga_id: null, blur: null },
                  avatar: { src: null, fallback: "initials", shape: null, useInAppHeader: false },
                  sidebar: [],
                  blocks: [],
                },
              };
            case "list_followed_manga":
            case "hydrate_followed_manga_tags":
              return FOLLOWED;
            case "get_manga_tags":
              if (window.__FAIL_CONTROL__.failTagsOnce) {
                window.__FAIL_CONTROL__.failTagsOnce = false;
                throw new Error("Falha simulada ao consultar tags");
              }
              return TAGS;
            case "search_manga": {
              const orderField = args.order?.field || "relevance";
              const tag = args.filters?.included_tags?.[0] || null;
              const offset = args.offset || 0;

              if (tag === "tag-drama") {
                return [];
              }

              if (tag && ${JSON.stringify(scenario.libraryMode === "allSaved")}) {
                return [
                  makeItem("saved-1", "Salva 1", { followed: true, tags: ["Fantasy"] }),
                  makeItem("saved-2", "Salva 2", { followed: true, tags: ["Fantasy"] }),
                ];
              }

              if (tag === "tag-fantasy" && offset === 0 && args.limit === 20) {
                return FANTASY_CANDIDATES;
              }
              if (tag === "tag-adventure" && offset === 0 && args.limit === 20) {
                return ADVENTURE_CANDIDATES;
              }

              if (${Boolean(scenario.raceDelayNewTab)} && orderField === "createdAt") {
                await new Promise((r) => setTimeout(r, 180));
              }
              if (${Boolean(scenario.raceDelayNewTab)} && orderField === "latestUploadedChapter") {
                await new Promise((r) => setTimeout(r, 20));
              }

              if (offset === 0 && window.__FAIL_CONTROL__.failCatalogOnce) {
                window.__FAIL_CONTROL__.failCatalogOnce = false;
                throw new Error("Falha simulada no catálogo");
              }
              if (offset > 0 && window.__FAIL_CONTROL__.failNextPageOnce) {
                window.__FAIL_CONTROL__.failNextPageOnce = false;
                throw new Error("Falha simulada na página seguinte");
              }

              if (orderField === "createdAt") return offset === 0 ? NEW_PAGE_1 : [];
              if (orderField === "latestUploadedChapter") return offset === 0 ? UPD_PAGE_1 : [];
              if (orderField === "followedCount") {
                return offset === 0 ? POP_PAGE_1 : POP_PAGE_2;
              }
              return [makeItem("search-hit-1", "Busca Relevância 1")];
            }
            case "get_manga": {
              const id = args.mangaId;
              const found = [...POP_PAGE_1, ...NEW_PAGE_1, ...UPD_PAGE_1].find((m) => m.id === id);
              return {
                ...(found || makeItem(id, "Obra " + id)),
                created_at: "2026-01-01T00:00:00Z",
                updated_at: "2026-01-01T00:00:00Z",
                mal_id: null,
                mal_score: null,
                mal_status: null,
              };
            }
            case "get_chapters":
              return [
                {
                  id: "ch-1",
                  manga_id: args.mangaId,
                  volume: "1",
                  chapter: "1",
                  title: "Capítulo Inicial",
                  translated_language: "pt-br",
                  scanlator_group: "Scan",
                  external_url: null,
                  publish_at: "2026-01-01T00:00:00Z",
                  readable_at: "2026-01-01T00:00:00Z",
                  pages: 10,
                  read: false,
                  is_new: true,
                  bookmarked: false,
                  page_offset: 0,
                },
              ];
            case "sync_manga_chapters":
            case "add_manga_history":
            case "get_followed_manga":
            case "last_reading_position":
              return null;
            case "get_categories":
              return [];
            case "manga_credits":
              return [["author-1", "Autor Teste", "author"]];
            case "get_chapter_languages":
              return ["pt-br"];
            default:
              return null;
          }
        },
      };
    })();
  `;
}

async function createConfiguredPage(browser, viewport, initScript) {
  const page = await browser.newPage();
  await page.setViewportSize(viewport);
  await page.addInitScript(initScript);
  return page;
}

async function runDesktopFullFlow(browser) {
  const page = await createConfiguredPage(
    browser,
    { width: 1280, height: 800, isMobile: false, hasTouch: false },
    makeDiscoverInitScript({
      scenario: {
        isAndroid: false,
        libraryMode: "populated",
        language: "en",
        contentRatings: ["safe", "suggestive", "erotica"],
        theme: "light",
        raceDelayNewTab: true,
        failTagsOnce: true,
        failNextPageOnce: true,
      },
    }),
  );

  try {
    await page.goto("#/?page=home");

    // 1. Sidebar has both Descobrir and Buscar cleanly distinguished
    const navItems = await page.evaluate(() =>
      Array.from(document.querySelectorAll("[data-nav-page]")).map((el) => ({
        page: el.getAttribute("data-nav-page"),
        text: el.textContent?.trim(),
      })),
    );
    assert.ok(navItems.some((n) => n.page === "discover" && n.text === "Descobrir"));
    assert.ok(navItems.some((n) => n.page === "search" && n.text === "Buscar"));

    // Navigate to Descobrir
    await page.click('[data-nav-page="discover"]');
    await page.waitForSelector('[data-testid="discover-cover-grid"]', { visible: true });

    // 2. Verify active tab is Populares, 6 covers rendered, missing cover fallback works, long title fits
    const overviewState = await page.evaluate(() => {
      const selectedTab = document.querySelector('[role="tab"][aria-selected="true"]');
      const cards = Array.from(document.querySelectorAll('[data-testid="discover-cover-grid"] .discover-cover-card'));
      const firstTitle = cards[0]?.querySelector(".discover-cover-title");
      const secondFallback = cards[1]?.querySelector(".manga-cover");
      return {
        selectedTabId: selectedTab?.getAttribute("data-discover-tab"),
        selectedTabText: selectedTab?.textContent?.trim(),
        coverCount: cards.length,
        firstBtnName: cards[0]?.getAttribute("aria-label"),
        firstTitleOverflowX: firstTitle ? firstTitle.scrollWidth > firstTitle.clientWidth + 1 : false,
        hasSecondFallback: Boolean(secondFallback && secondFallback.textContent?.includes("capa indisponível")),
      };
    });
    assert.equal(overviewState.selectedTabId, "popular");
    assert.equal(overviewState.selectedTabText, "Populares");
    assert.equal(overviewState.coverCount, 6);
    assert.ok(overviewState.firstBtnName?.includes("Obra Popular"));
    assert.equal(overviewState.hasSecondFallback, true);

    // 3. Isolated recommendations error recovery (failTagsOnce was true -> shows retry only in recs)
    await page.waitForSelector('[data-testid="discover-recommendations-error"]', { visible: true });
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('[data-testid="discover-cover-grid"] .discover-cover-card').length),
      6,
      "Catalog covers remain visible when recommendations fail",
    );
    const searchCallsBeforeRecRetry = await page.evaluate(
      () => window.__IPC_LOG__.filter((e) => e.command === "search_manga").length,
    );
    await page.click('[data-testid="discover-recommendations-error"] button');
    await page.waitForSelector('[data-testid="discover-recommendations-grid"]', { visible: true });

    // Confirm active tab fired BEFORE recommendation genre queries, and retry did not re-query popular tab
    const recChecks = await page.evaluate((beforeCount) => {
      const searchCalls = window.__IPC_LOG__.filter((e) => e.command === "search_manga");
      const firstCallOrder = searchCalls[0]?.args?.order;
      const cards = Array.from(document.querySelectorAll('[data-testid="discover-recommendations-grid"] .discover-rec-item'));
      const reasons = cards.map((c) => c.querySelector(".discover-rec-reason")?.textContent?.trim());
      const ids = cards.map((c) => c.getAttribute("data-manga-id"));
      const gridStyle = getComputedStyle(document.querySelector('[data-testid="discover-recommendations-grid"]'));
      return {
        firstCallOrder,
        firstCallLang: searchCalls[0]?.args?.filters?.available_translated_language,
        firstCallRatings: searchCalls[0]?.args?.filters?.content_ratings,
        popularRequeriedOnRecRetry: searchCalls.slice(beforeCount).some((c) => c.args?.order?.field === "followedCount" && !c.args?.filters?.included_tags?.length),
        count: cards.length,
        ids,
        reasons,
        gridTemplateColumns: gridStyle.gridTemplateColumns,
      };
    }, searchCallsBeforeRecRetry);

    assert.deepEqual(recChecks.firstCallOrder, { field: "followedCount", direction: "desc" });
    assert.equal(recChecks.firstCallLang, "en");
    assert.deepEqual(recChecks.firstCallRatings, ["safe", "suggestive", "erotica"]);
    assert.equal(recChecks.popularRequeriedOnRecRetry, false);
    assert.equal(recChecks.count, 6);
    assert.equal(new Set(recChecks.ids).size, 6, "Duplicate candidates between genres must be removed");
    assert.ok(!recChecks.ids.includes("saved-1"), "Already-saved manga must be excluded");
    assert.equal(recChecks.reasons[0], "Porque você lê fantasia");
    assert.equal(recChecks.reasons[1], "Porque você lê aventura");
    assert.ok(recChecks.gridTemplateColumns.split(" ").length === 2, "Desktop recommendations must use 2 columns");

    // 4. Keyboard navigation across tabs + rapid tab switch race-condition immunity
    await navigateTabsWithKeyboard(page, ".discover-tablist");
    // Rapid click: Novos (slow 180ms) -> Atualizados (fast 20ms)
    await page.click('[data-discover-tab="new"]');
    await page.click('[data-discover-tab="updated"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="discover-cover-grid"] .discover-cover-card')?.getAttribute("data-manga-id") === "upd-1",
    );
    // Wait past the 180ms slow Novos response to verify stale response does NOT overwrite Atualizados
    await new Promise((r) => setTimeout(r, 240));
    const afterRaceId = await page.evaluate(() =>
      document.querySelector('[data-testid="discover-cover-grid"] .discover-cover-card')?.getAttribute("data-manga-id"),
    );
    assert.equal(afterRaceId, "upd-1", "Stale tab response must be ignored");

    // 5. Session cache reuse when switching back to Populares
    const callsBeforeBackToPop = await page.evaluate(
      () => window.__IPC_LOG__.filter((e) => e.command === "search_manga" && !e.args?.filters?.included_tags?.length).length,
    );
    await page.click('[data-discover-tab="popular"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="discover-cover-grid"] .discover-cover-card')?.getAttribute("data-manga-id") === "pop-1",
    );
    const callsAfterBackToPop = await page.evaluate(
      () => window.__IPC_LOG__.filter((e) => e.command === "search_manga" && !e.args?.filters?.included_tags?.length).length,
    );
    assert.equal(callsAfterBackToPop, callsBeforeBackToPop, "Cached tab must not trigger duplicate search_manga call");

    // 6. Paginated listing ("Ver mais"), page 2 failure keeping page 1 + retry recovery
    await page.click('[data-testid="discover-see-more"]');
    await page.waitForSelector('[data-testid="discover-load-more"]', { visible: true });
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('[data-testid="discover-cover-grid"] .discover-cover-card').length),
      24,
    );
    await page.click('[data-testid="discover-load-more"]');
    await page.waitForSelector('[data-testid="discover-load-more-error"]', { visible: true });
    assert.equal(
      await page.evaluate(() => document.querySelectorAll('[data-testid="discover-cover-grid"] .discover-cover-card').length),
      24,
      "Page 1 covers must stay visible when page 2 fails",
    );
    await page.click('[data-testid="discover-load-more-error"] button');
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="discover-cover-grid"] .discover-cover-card').length === 30,
    );

    // 7. Scroll + open manga from Novos no catálogo + Voltar restores tab, results, and scroll
    await page.click('[data-discover-tab="new"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="discover-cover-grid"] .discover-cover-card')?.getAttribute("data-manga-id") === "new-1",
    );
    await page.evaluate(() => {
      document.querySelector('[data-manga-id="new-18"]')?.scrollIntoView({ block: "center", behavior: "instant" });
    });
    const savedY = await page.evaluate(() => window.scrollY);
    assert.ok(savedY > 50, `Expected non-zero scrollY before opening manga, got ${savedY}`);
    await page.click('[data-manga-id="new-18"]');
    await page.waitForSelector(".mangaba-detail-hero", { visible: true });
    await page.click('.mangaba-topline button');
    await page.waitForSelector('[data-testid="discover-cover-grid"]', { visible: true });
    const restored = await page.evaluate(() => ({
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-discover-tab"),
      firstId: document.querySelector('[data-testid="discover-cover-grid"] .discover-cover-card')?.getAttribute("data-manga-id"),
      scrollY: window.scrollY,
    }));
    assert.equal(restored.tab, "new");
    assert.equal(restored.firstId, "new-1");
    assert.ok(Math.abs(restored.scrollY - savedY) <= 5, `Expected scrollY ~${savedY}, got ${restored.scrollY}`);

    // 8. Search page compatibility (omits order)
    await page.click('[data-nav-page="search"]');
    await page.waitForSelector("#query", { visible: true });
    await page.fill("#query", "Naruto");
    await page.click('form.mangaba-topline button[type="submit"]');
    await page.waitForFunction(() =>
      window.__IPC_LOG__.some((e) => e.command === "search_manga" && e.args?.query === "Naruto"),
    );
    const searchCall = await page.evaluate(() =>
      window.__IPC_LOG__.find((e) => e.command === "search_manga" && e.args?.query === "Naruto"),
    );
    assert.equal("order" in searchCall.args, false, "Regular Search must omit order for relevance default");

    // A cached visit must revalidate preferences before showing covers or querying MangaDex.
    await page.evaluate(() => {
      window.__settingsGate = new Promise((resolve) => { window.__releaseSettings = resolve; });
      window.__settingsFail = true;
      window.__ratings = ["safe"];
      window.__IPC_LOG__.length = 0;
    });
    await page.click('[data-nav-page="discover"]');
    await page.waitForFunction(() => window.__IPC_LOG__.some((e) => e.command === "get_settings"));
    assert.equal(await page.evaluate(() => document.querySelectorAll("[data-manga-id]").length), 0);
    await page.evaluate(() => window.__releaseSettings());
    await page.waitForFunction(() => document.body.textContent.includes("settings unavailable"));
    assert.equal(await page.evaluate(() => window.__IPC_LOG__.some((e) => e.command === "search_manga")), false);
    await page.evaluate(() => { window.__settingsFail = false; });
    await page.click('[data-testid="discover-preferences-error"] button');
    await page.waitForSelector('[data-testid="discover-cover-grid"]', { visible: true });
    const refreshed = await page.evaluate(() => window.__IPC_LOG__.filter((e) => e.command === "search_manga"));
    assert.ok(refreshed.length > 0);
    for (const call of refreshed) assert.deepEqual(call.args.filters.content_ratings, ["safe"]);

    // Dark theme & narrow viewport check
    await page.click(".mangaba-theme-toggle");
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
    await page.setViewportSize({ width: 360, height: 780, isMobile: true, hasTouch: true });
    await assertNoHorizontalOverflow(page);
  } finally {
    await page.close();
  }
}

async function runFirstUseAndEmptyFilterCases(browser) {
  for (const libraryMode of ["empty", "unmatched", "allSaved"]) {
    const page = await createConfiguredPage(
      browser,
      { width: 1280, height: 800, isMobile: false, hasTouch: false },
      makeDiscoverInitScript({
        scenario: { isAndroid: false, libraryMode },
      }),
    );
    try {
      await page.goto("#/?page=discover");
      await page.waitForSelector('[data-testid="discover-explore-genres"]', { visible: true });
      if (libraryMode === "empty") {
        // Select Drama -> empty state identifies genre + language; remove filter -> restores results
        await page.click('[data-genre-id="tag-drama"]');
        await page.waitForSelector('[data-testid="discover-catalog-empty"]', { visible: true });
        const emptyText = await page.evaluate(
          () => document.querySelector('[data-testid="discover-catalog-empty"]')?.textContent || "",
        );
        assert.ok(emptyText.includes("Drama"), `Expected empty state to identify Drama, got: ${emptyText}`);
        assert.ok(emptyText.toLowerCase().includes("portugu"), `Expected empty state to identify language, got: ${emptyText}`);
        await page.click('[data-testid="discover-clear-genre"]');
        await page.waitForSelector('[data-testid="discover-cover-grid"]', { visible: true });
      }
    } finally {
      await page.close();
    }
  }
}

async function runAndroidFlow(browser) {
  const page = await createConfiguredPage(
    browser,
    { width: 360, height: 780, isMobile: true, hasTouch: true },
    makeDiscoverInitScript({
      scenario: {
        isAndroid: true,
        libraryMode: "populated",
        theme: "dark",
      },
    }),
  );

  try {
    await page.goto("#/?page=home");
    // 4th destination in Android bottom nav is Descobrir
    const bottomNav = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".android-shell nav button")).map((b) => b.textContent?.trim()),
    );
    assert.deepEqual(bottomNav, ["Continuar lendo", "Biblioteca", "Buscar", "Descobrir"]);
    await assertTouchTargets(page, ".android-shell nav button", 44);
    await assertNoHorizontalOverflow(page);

    await page.click(".android-shell nav button:nth-child(4)");
    await page.waitForSelector('[data-testid="discover-cover-strip"]', { visible: true });
    await page.waitForSelector('[data-testid="discover-recommendations-grid"]', { visible: true });
    await assertNoHorizontalOverflow(page);
    await assertTouchTargets(page, ".discover-tab", 44);
    await assertTouchTargets(page, '[data-testid="discover-see-more"]', 44);

    // Check horizontal strip peek (next cover partially visible) & 1-column recommendations
    const androidLayout = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="discover-cover-strip"]');
      const stripRect = strip.getBoundingClientRect();
      const cards = Array.from(strip.querySelectorAll(".discover-cover-card"));
      const thirdRect = cards[2].getBoundingClientRect();
      const recGrid = document.querySelector('[data-testid="discover-recommendations-grid"]');
      const recCols = getComputedStyle(recGrid).gridTemplateColumns.split(" ").length;
      const bottomNavRect = document.querySelector(".android-shell nav").getBoundingClientRect();
      const mainRect = document.querySelector(".android-shell main").getBoundingClientRect();
      return {
        cardCount: cards.length,
        thirdPeeks: thirdRect.left < stripRect.right && thirdRect.right > stripRect.right,
        recCols,
        bottomClearance: mainRect.height >= bottomNavRect.height,
      };
    });
    assert.equal(androidLayout.cardCount, 6);
    assert.equal(androidLayout.thirdPeeks, true, "3rd cover should peek at the right edge of Android strip");
    assert.equal(androidLayout.recCols, 1, "Android recommendations must be single-column");
    assert.equal(androidLayout.bottomClearance, true);

    // Scroll strip horizontally and page vertically to a recommendation card, open manga, then go back via history.back()
    await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="discover-cover-strip"]');
      strip.scrollLeft = 140;
      strip.dispatchEvent(new Event("scroll"));
      const lastRec = document.querySelector('[data-testid="discover-recommendations-grid"] .discover-rec-item:last-child');
      lastRec?.scrollIntoView({ block: "center", behavior: "instant" });
    });
    const beforeOpen = await page.evaluate(() => ({
      scrollLeft: document.querySelector('[data-testid="discover-cover-strip"]').scrollLeft,
      scrollY: window.scrollY,
    }));
    assert.ok(beforeOpen.scrollLeft >= 100);
    assert.ok(beforeOpen.scrollY >= 100, `Expected vertical scrollY >= 100, got ${beforeOpen.scrollY}`);

    await page.click('[data-testid="discover-recommendations-grid"] .discover-rec-item:last-child');
    await page.waitForSelector(".mangaba-detail-hero", { visible: true });
    await page.evaluate(() => window.history.back());
    await page.waitForSelector('[data-testid="discover-cover-strip"]', { visible: true });
    await new Promise((r) => setTimeout(r, 80));

    const afterBack = await page.evaluate(() => ({
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute("data-discover-tab"),
      scrollLeft: document.querySelector('[data-testid="discover-cover-strip"]').scrollLeft,
      scrollY: window.scrollY,
    }));
    assert.equal(afterBack.tab, "popular");
    assert.ok(
      Math.abs(afterBack.scrollLeft - beforeOpen.scrollLeft) <= 4,
      `Expected horizontal scrollLeft ~${beforeOpen.scrollLeft}, got ${afterBack.scrollLeft}`,
    );
    assert.ok(
      Math.abs(afterBack.scrollY - beforeOpen.scrollY) <= 5,
      `Expected vertical scrollY ~${beforeOpen.scrollY}, got ${afterBack.scrollY}`,
    );
  } finally {
    await page.close();
  }
}

async function runCatalogErrorIsolationCase(browser) {
  const page = await createConfiguredPage(
    browser,
    { width: 1280, height: 800, isMobile: false, hasTouch: false },
    makeDiscoverInitScript({
      scenario: {
        isAndroid: false,
        libraryMode: "populated",
        failCatalogOnce: true,
      },
    }),
  );
  try {
    await page.goto("#/?page=discover");
    await page.waitForSelector('[data-testid="discover-catalog-error"]', { visible: true });
    await page.waitForSelector('[data-testid="discover-recommendations-grid"]', { visible: true });
    await page.click('[data-testid="discover-catalog-error"] button');
    await page.waitForSelector('[data-testid="discover-cover-grid"]', { visible: true });
  } finally {
    await page.close();
  }
}

async function main() {
  const browser = await CdpBrowser.launch({ distDir: DIST_DIR });
  try {
    await runDesktopFullFlow(browser);
    console.log("PASSED desktop-discover-full-flow");
    await runFirstUseAndEmptyFilterCases(browser);
    console.log("PASSED discover-first-use-and-empty-filters");
    await runCatalogErrorIsolationCase(browser);
    console.log("PASSED discover-catalog-error-isolation");
    await runAndroidFlow(browser);
    console.log("PASSED android-discover-shell-and-scroll-restoration");
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
