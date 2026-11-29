import assert from "node:assert/strict";

export const tests = [
  {
    id: "T2-01-EDIT-MODE-LIVE-PREVIEW-CANCEL-APPLY-RESTORE",
    tier: 2,
    features: ["F10", "F11", "F12", "F13"],
    tags: ["tier2", "edit-mode"],
    title: "Edit Mode provides live preview, in-place controls, Cancelar revert, Salvar persistence across reload, and Restaurar padrão reset",
    async run({ page, backend, helpers }) {
      backend.richLibraryWithRatings();
      await helpers.appDriver.openProfile(page, { method: "hash" });

      await helpers.appDriver.openEditMode(page);
      assert.equal(await page.evaluate(() => document.querySelector('[data-testid="profile-apply-button"]').disabled), true);
      await page.click('[data-testid="profile-appearance"]');
      await page.fill('[aria-label="Cor de destaque personalizada"]', "#3b82f6");
      await page.fill('[data-testid="edit-identity-name"]', "Nome Temporário");
      await page.fill('[data-testid="edit-about-markdown"]', "Texto em **pré-visualização**");

      const livePreview = await page.evaluate(() => ({
        accent: document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent"),
        name: document.querySelector('[data-testid="edit-identity-name"]')?.value,
        bio: document.querySelector('[data-testid="profile-block-about"]')?.textContent || "",
      }));
      assert.equal(livePreview.accent, "#3b82f6");
      assert.equal(livePreview.name, "Nome Temporário");
      assert.ok(livePreview.bio.includes("pré-visualização"));

      // Click Cancelar -> reverts to saved default
      await page.evaluate(() => { window.confirm = () => false; });
      await helpers.appDriver.cancelEditChanges(page);
      assert.equal(await page.evaluate(() => document.querySelector('[data-testid="edit-identity-name"]').value), "Nome Temporário");
      await page.evaluate(() => { window.confirm = () => true; });
      await helpers.appDriver.cancelEditChanges(page);
      const afterCancel = await page.evaluate(() => ({
        panelPresent: Boolean(document.querySelector('[data-testid="profile-edit-panel"]')),
        accent: document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent"),
        name: document.querySelector('[data-testid="profile-display-name"]')?.textContent?.trim(),
      }));
      assert.equal(afterCancel.panelPresent, false);
      assert.equal(afterCancel.accent, "#d17a5f");
      assert.notEqual(afterCancel.name, "Nome Temporário");

      // 3. Re-open Edit Mode, modify theme, banner, identity, header avatar toggle, and click Aplicar
      await helpers.appDriver.openEditMode(page);
      await page.click('[data-testid="profile-appearance"]');
      await page.fill('[aria-label="Cor de destaque personalizada"]', "#4e7454");
      await page.fill('[data-testid="edit-identity-name"]', "Miel Reader");
      await page.fill('[data-testid="edit-identity-handle"]', "@miel_zip");
      await page.fill('[data-testid="edit-identity-status"]', "Colecionando seinen");
      await page.click('[aria-label="Alterar banner"]');
      await page.evaluate(() => Array.from(document.querySelectorAll("dialog[open] button")).find(b => b.textContent==="Capa de mangá").click());
      await page.fill('dialog[open] input[type="range"]:first-of-type', "40");
      await page.evaluate(() => document.querySelector("dialog[open]").close());
      await helpers.appDriver.applyEditChanges(page);
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="profile-edit-panel"]'),
      );

      await page.click('[data-nav-page="settings"]');
      await page.waitForSelector('button[role="switch"]:not(:disabled)');
      await page.evaluate(()=>document.querySelector('button[role=switch]').click());
      await page.waitForSelector('[data-testid="app-header-avatar"]');
      await page.click('[data-nav-page="profile"]');
      await helpers.appDriver.waitForProfileReady(page);
      const headerAvatarInitials = await page.evaluate(() =>
        document.querySelector('[data-testid="app-header-avatar"]')?.textContent?.trim() || "",
      );
      assert.equal(headerAvatarInitials, "MR");

      // Reload page and confirm persistence
      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);
      const afterReload = await page.evaluate(() => ({
        accent: document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent"),
        name: document.querySelector('[data-testid="profile-display-name"]')?.textContent?.trim(),
        handle: document.querySelector('[data-testid="profile-handle"]')?.textContent?.trim(),
        status: document.querySelector('[data-testid="profile-status-pill"]')?.textContent?.trim(),
        bannerPos: document.querySelector('[data-testid="profile-banner"]')?.getAttribute("data-banner-position"),
      }));
      assert.equal(afterReload.accent, "#4e7454");
      assert.equal(afterReload.name, "Miel Reader");
      assert.equal(afterReload.handle, "@miel_zip");
      assert.ok(afterReload.status.includes("Colecionando seinen"));
      assert.equal(afterReload.bannerPos, "40% 30%");

      // 4. Open Edit Mode and click Restaurar padrão -> resets to default v2
      await helpers.appDriver.openEditMode(page);
      await helpers.appDriver.restoreDefaultProfile(page);
      await page.waitForFunction(
        () => document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent") === "#d17a5f",
      );
      const afterRestore = await page.evaluate(() => ({
        accent: document.querySelector('[data-testid="profile-root"]')?.getAttribute("data-accent"),
        bannerPos: document.querySelector('[data-testid="profile-banner"]')?.getAttribute("data-banner-position"),
      }));
      assert.equal(afterRestore.accent, "#d17a5f");
      assert.equal(afterRestore.bannerPos, "center 30%");
    },
  },
  {
    id: "T2-02-BLOCK-REORDER-VISIBILITY-AND-JSON-ROUNDTRIP",
    tier: 2,
    features: ["F12", "F14", "F15"],
    tags: ["tier2", "blocks", "json"],
    title: "Block reordering, visibility eye toggle, and JSON export/import round-trip persist cleanly",
    async run({ page, backend, helpers }) {
      backend.richLibraryNoRatings();
      await helpers.appDriver.openProfile(page, { method: "hash" });
      await helpers.appDriver.openEditMode(page);

      // Move 'stats' up twice and hide 'completed'
      await page.evaluate(() => document.querySelector('[data-editor-block="stats"] [draggable]').focus());
      await page.press("ArrowUp");
      await page.press("ArrowUp");
      await page.click('[data-editor-block="completed"] [aria-label^="Ocultar"]');
      await helpers.appDriver.applyEditChanges(page);
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="profile-edit-panel"]'),
      );

      const visibleOrder = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="profile-blocks-column"] > *')).map(
          (el) => el.getAttribute("data-block-id") || el.id,
        ),
      );
      assert.deepEqual(visibleOrder, ["about", "stats", "reading", "favorites"]);

      // Reload and verify order + hidden block persisted
      await page.reload();
      await helpers.appDriver.waitForProfileReady(page);
      const orderAfterReload = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-testid="profile-blocks-column"] > *')).map(
          (el) => el.getAttribute("data-block-id") || el.id,
        ),
      );
      assert.deepEqual(orderAfterReload, ["about", "stats", "reading", "favorites"]);

      // Export JSON, reset profile, then import exported JSON and verify full round-trip
      await helpers.appDriver.openEditMode(page);
      await helpers.appDriver.openEditAction(page,"export");
      await page.waitForSelector('[data-testid="profile-json-textarea"]',{visible:true});
      const exportedJson=await page.evaluate(()=>document.querySelector('[data-testid="profile-json-textarea"]').value);
      assert.equal(JSON.parse(exportedJson).schemaVersion,2);
      await page.click('dialog[open] [aria-label="Fechar"]');
      await helpers.appDriver.restoreDefaultProfile(page);
      await page.waitForFunction(()=>document.querySelectorAll("[data-editor-block]")[1]?.dataset.editorBlock==="reading");
      assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll("[data-editor-block]"),el=>el.dataset.editorBlock)),["about","reading","completed","stats","favorites"]);
      await helpers.appDriver.openEditAction(page,"import");
      await page.fill('[data-testid="profile-json-textarea"]',exportedJson);
      await page.click('[data-testid="profile-confirm-action"]');
      await page.waitForFunction(()=>!document.querySelector(".pe-modal[open]"));
      await page.waitForFunction(()=>document.querySelectorAll("[data-editor-block]")[1]?.dataset.editorBlock==="stats");
      await helpers.appDriver.cancelEditChanges(page);
      await page.waitForFunction(()=>!document.querySelector('[data-testid="profile-edit-panel"]'));
      assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('[data-testid="profile-blocks-column"] > *'),el=>el.getAttribute("data-block-id")||el.id)),visibleOrder);
    },
  },
  {
    id: "T2-03-ACHIEVEMENTS-FAVORITES-TABS-AND-MANGADEX-SYNC",
    tier: 2,
    features: ["F05", "F07", "F16", "F17"],
    tags: ["tier2", "achievements", "favorites", "mangadex"],
    title: "Sidebar achievements derive from reading history, 4-tab Favorites switch & edit, and MangaDex sync updates statuses/favorites and switches chip to 'Sincronizado com MangaDex'",
    async run({ page, backend, helpers }) {
      backend.mangaDexConnected({ synced: false });
      await helpers.appDriver.openProfile(page, { method: "hash" });

      // 1. Verify sidebar achievements derived from reading history
      const achInfo = await page.evaluate(() => {
        const countBadge = document.querySelector('[data-testid="profile-achievements-count"]')?.textContent?.trim() || "";
        const unlockedEls = document.querySelectorAll('[data-testid^="achievement-"][data-unlocked="true"]');
        const lockedEls = document.querySelectorAll('[data-testid^="achievement-"][data-unlocked="false"]');
        return {
          countBadge,
          unlockedCount: unlockedEls.length,
          lockedCount: lockedEls.length,
        };
      });
      assert.ok(achInfo.unlockedCount >= 5, `Expected >= 5 unlocked achievements, got ${achInfo.unlockedCount}`);
      assert.ok(achInfo.lockedCount >= 1, "Expected at least 1 locked higher-tier achievement");
      assert.equal(achInfo.countBadge, `${achInfo.unlockedCount}/${achInfo.unlockedCount + achInfo.lockedCount}`);

      // 2. Verify 4 Favorites tabs (Mangás, Personagens, Autores, Grupos de scan)
      const tabKeys = ["manga", "characters", "authors", "groups"];
      for (const key of tabKeys) {
        await page.click(`[data-testid="favorites-tab-${key}"]`);
        const isSelected = await page.evaluate(
          (k) => {
            const tab = document.querySelector(`[data-testid="favorites-tab-${k}"]`);
            const panel = document.querySelector(`[data-testid="favorites-panel-${k}"]`);
            return {
              ariaSelected: tab?.getAttribute("aria-selected"),
              panelHidden: panel?.hasAttribute("hidden"),
              itemCount: panel?.querySelectorAll('[data-testid^="favorite-item-"]').length ?? 0,
            };
          },
          key,
        );
        assert.equal(isSelected.ariaSelected, "true");
        assert.equal(isSelected.panelHidden, false);
        assert.ok(isSelected.itemCount >= 1, `Expected favorite items in tab ${key}`);
      }

      // 3. Before MangaDex sync, source chip is 'Dados locais'
      const preSyncChip = await page.evaluate(() =>
        document.querySelector('[data-testid="profile-source-chip"]')?.textContent?.trim(),
      );
      assert.equal(preSyncChip, "Dados locais");

      // 4. Click 'Sincronizar MangaDex' button -> merges remote follows/statuses/groups & flips chip
      await page.click('[data-testid="profile-sync-mangadex-button"]');
      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="profile-source-footer"]')?.getAttribute("data-sync-state") ===
          "mangadex",
      );

      const postSyncState = await page.evaluate(() => ({
        chip: document.querySelector('[data-testid="profile-source-chip"]')?.textContent?.trim(),
        totalText: document.querySelector('[data-testid="stats-total-entries"]')?.textContent?.trim(),
        groupsTabText: document.querySelector('[data-testid="favorites-tab-groups"]')?.textContent?.trim(),
      }));
      assert.equal(postSyncState.chip, "Sincronizado com MangaDex");
      assert.ok(
        postSyncState.totalText.includes("29"),
        `Expected total entries to update to 29 after MangaDex sync, got ${postSyncState.totalText}`,
      );
      assert.ok(
        postSyncState.groupsTabText.includes("(4)"),
        `Expected scanlation groups count (4) after sync, got ${postSyncState.groupsTabText}`,
      );
    },
  },
];

export default tests;
