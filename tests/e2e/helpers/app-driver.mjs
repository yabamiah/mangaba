import assert from "node:assert/strict";

export async function waitForProfileReady(page, { timeout = 8000 } = {}) {
  await page.waitForFunction(
    () => {
      const root = document.querySelector(".mangaba-profile-root, [data-testid='profile-root'], [data-page='profile']");
      if (!root) return false;
      const loading = root.querySelector("[data-loading='true']");
      return !loading;
    },
    undefined,
    { timeout },
  );
}

export async function openProfile(page, { method = "hash", timeout = 8000 } = {}) {
  if (method === "nav") {
    await page.goto("#/page=home");
    const clicked = await page.evaluate(() => {
      const btn =
        document.querySelector('button[aria-label="Perfil"]') ||
        document.querySelector('button[aria-label="Profile"]') ||
        document.querySelector('[data-nav-page="profile"]');
      if (!btn) return false;
      btn.click();
      return true;
    });
    assert.ok(clicked, "Profile navigation button not found in AppShell");
  } else {
    await page.goto("#/page=profile");
  }
  await waitForProfileReady(page, { timeout });
}

export async function openEditMode(page) {
  const clicked = await page.evaluate(() => {
    const btn =
      document.querySelector('[data-testid="profile-edit-button"]') ||
      Array.from(document.querySelectorAll("button")).find((b) =>
        /editar perfil|edit profile/i.test(b.textContent || b.getAttribute("aria-label") || ""),
      );
    if (!btn) return false;
    btn.click();
    return true;
  });
  assert.ok(clicked, "Edit Profile button not found");
  await page.waitForSelector('[data-testid="profile-edit-panel"], .profile-edit-panel', { visible: true });
}

export async function applyEditChanges(page) {
  const clicked = await page.evaluate(() => {
    const btn =
      document.querySelector('[data-testid="profile-apply-button"]') ||
      Array.from(document.querySelectorAll("button")).find((b) =>
        /^\s*(aplicar|apply)\s*$/i.test(b.textContent || ""),
      );
    if (!btn) return false;
    btn.click();
    return true;
  });
  assert.ok(clicked, "Apply button not found in Edit Profile panel");
}

export async function cancelEditChanges(page) {
  const clicked = await page.evaluate(() => {
    const btn =
      document.querySelector('[data-testid="profile-cancel-button"]') ||
      Array.from(document.querySelectorAll("button")).find((b) =>
        /^\s*(cancelar|cancel)\s*$/i.test(b.textContent || ""),
      );
    if (!btn) return false;
    btn.click();
    return true;
  });
  assert.ok(clicked, "Cancel button not found in Edit Profile panel");
}

export async function openEditAction(page, action) {
  await page.click('[aria-label="Mais opções"]');
  await page.click(`[data-testid="profile-action-${action}"]`);
}

export async function restoreDefaultProfile(page) {
  await openEditAction(page, "restore");
  await page.click('[data-testid="profile-confirm-action"]');
  await page.waitForFunction(() => !document.querySelector(".pe-modal[open]"));
}
