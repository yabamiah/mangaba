import assert from "node:assert/strict";

export const tests = [
  {
    id: "T2-04-MOBILE-PROFILE-EDITOR",
    tier: 2,
    features: ["F10", "F12"],
    tags: ["mobile", "edit-mode"],
    title:
      "Mobile appearance sheet shares the viewport, avatar drop previews, and new blocks can be removed",
    async run({ page, backend, helpers }) {
      backend.richLibraryWithRatings();
      await page.setViewportSize({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await helpers.appDriver.openProfile(page);
      await helpers.appDriver.openEditMode(page);
      await page.click('[data-testid="profile-appearance"]');
      const areas = await page.evaluate(() => {
        const preview = document.querySelector(".pe-preview").getBoundingClientRect();
        const sheet = document.querySelector(".pe-appearance").getBoundingClientRect();
        return {
          previewBottom: preview.bottom,
          sheetTop: sheet.top,
          sheetBottom: sheet.bottom,
          height: innerHeight,
          previewHeight: preview.height,
        };
      });
      assert.ok(
        areas.previewHeight > 150 &&
          areas.previewBottom <= areas.sheetTop + 1 &&
          areas.sheetBottom <= areas.height,
        JSON.stringify(areas)
      );
      await page.click('[data-choice="dark"]');
      assert.equal(
        await page.evaluate(
          () => document.querySelector('[data-testid="profile-root"]').dataset.effectiveMode
        ),
        "dark"
      );
      await page.click('[aria-label="Fechar aparência"]');
      await page.click('[aria-label="Alterar avatar"]');
      await page.evaluate(() => {
        const bytes = Uint8Array.from(
          atob(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5W7u8AAAAASUVORK5CYII="
          ),
          (c) => c.charCodeAt(0)
        );
        const data = new DataTransfer();
        data.items.add(new File([bytes], "avatar.png", { type: "image/png" }));
        document
          .querySelector("dialog[open] .pe-drop")
          .dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: data }));
      });
      await page.waitForSelector('[data-testid="profile-avatar"][data-has-image="true"]');
      await page.click('[data-choice="rounded"]');
      await page.press("Escape");
      await page.click('[aria-label="Adicionar bloco"]');
      await page.evaluate(() =>
        Array.from(document.querySelectorAll("dialog[open] button"))
          .find((b) => b.textContent === "Nota")
          .click()
      );
      await page.waitForSelector('[aria-label="Remover Nota"]');
      await page.click('[aria-label="Remover Nota"]');
      await page.waitForFunction(() => !document.querySelector('[aria-label="Remover Nota"]'));
      await helpers.a11y.assertNoHorizontalOverflow(page);
    },
  },
];
