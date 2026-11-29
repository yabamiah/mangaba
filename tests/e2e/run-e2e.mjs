#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CdpBrowser, resolveChromeBinary } from "./harness/cdp-browser.mjs";
import {
  MockBackend,
  detectRasterImageMagic,
  migrateProfileV1ToV2,
  sanitizeCustomCss,
  validateProfileV2,
} from "./harness/mock-backend.mjs";
import { attachTauriIpcAdapter, buildTauriInitScript } from "./harness/tauri-ipc-adapter.mjs";
import * as wcag from "./helpers/wcag.mjs";
import * as networkSpy from "./helpers/network-spy.mjs";
import * as a11y from "./helpers/a11y-assertions.mjs";
import * as security from "./helpers/security-assertions.mjs";
import * as appDriver from "./helpers/app-driver.mjs";
import {
  MAX_IMAGE_BYTES,
  createBoundaryValidPngBuffer,
  createFakeExePngBuffer,
  createMaliciousSvgBuffer,
  createOversizedPngBuffer,
  createPayloadExeBuffer,
} from "./fixtures/assets/asset-generator.mjs";

const E2E_ROOT = import.meta.dirname;
const REPO_ROOT = resolve(E2E_ROOT, "../..");
const FIXTURES_DIR = join(E2E_ROOT, "fixtures");

const DISCOVERY_DIRS = [
  "tier1",
  "tier2",
  "tier3",
  "tier4",
  "dimension9",
];

const VALID_CLI_TIERS = new Set(["1", "2", "3", "4", "dim9", "dimension9", "all"]);

function normalizeTierToken(token) {
  const lower = String(token || "").trim().toLowerCase();
  return lower === "dimension9" ? "dim9" : lower;
}

export function parseCliArgs(argv) {
  const opts = {
    tiers: [],
    mode: "live",
    list: false,
    json: false,
    grep: null,
    build: false,
  };

  for (const arg of argv) {
    if (arg === "--list") {
      opts.list = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--self-check") {
      opts.mode = "self-check";
    } else if (arg === "--build") {
      opts.build = true;
    } else if (arg.startsWith("--mode=")) {
      const m = arg.slice("--mode=".length).trim();
      if (m !== "live" && m !== "self-check") {
        throw new Error(`Invalid --mode value: ${m} (expected live|self-check)`);
      }
      opts.mode = m;
    } else if (arg.startsWith("--tier=")) {
      const raw = arg.slice("--tier=".length);
      const parts = raw
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (parts.length === 0) {
        throw new Error("Invalid --tier value: cannot be empty (expected 1|2|3|4|dim9|dimension9|all)");
      }
      for (const part of parts) {
        if (!VALID_CLI_TIERS.has(part)) {
          throw new Error(`Invalid --tier value: "${part}" (expected 1|2|3|4|dim9|dimension9|all)`);
        }
        opts.tiers.push(normalizeTierToken(part));
      }
    } else if (arg.startsWith("--grep=")) {
      const pattern = arg.slice("--grep=".length);
      if (!pattern) {
        throw new Error("Invalid --grep value: pattern cannot be empty");
      }
      try {
        new RegExp(pattern, "i");
      } catch (err) {
        throw new Error(`Invalid --grep regex "${pattern}": ${err.message}`);
      }
      opts.grep = pattern;
    } else {
      throw new Error(`Unknown CLI flag: ${arg}`);
    }
  }

  if (opts.tiers.length === 0) opts.tiers.push("all");
  return opts;
}

function walkTestFiles(dirPath) {
  if (!existsSync(dirPath)) return [];
  const entries = readdirSync(dirPath, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name, "en"),
  );
  const files = [];
  for (const entry of entries) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTestFiles(full));
    } else if (entry.isFile() && (entry.name.endsWith(".test.mjs") || entry.name.endsWith(".spec.mjs"))) {
      files.push(full);
    }
  }
  return files;
}

export function validateTestCaseSchema(tc, relFile) {
  if (!tc || typeof tc !== "object") {
    throw new Error(`Invalid test case export in ${relFile}: expected object`);
  }
  if (typeof tc.id !== "string" || !tc.id.trim()) {
    throw new Error(`Test case in ${relFile} missing non-empty string id`);
  }
  const validTiers = new Set([1, 2, 3, 4, "dim9", "dimension9"]);
  if (!validTiers.has(tc.tier)) {
    throw new Error(`Test case ${tc.id} in ${relFile} has invalid tier: ${tc.tier}`);
  }
  if (!Array.isArray(tc.features)) {
    throw new Error(`Test case ${tc.id} in ${relFile} must declare features: string[]`);
  }
  if (tc.tags !== undefined && !Array.isArray(tc.tags)) {
    throw new Error(`Test case ${tc.id} in ${relFile} tags must be string[]`);
  }
  if (typeof tc.title !== "string" || !tc.title.trim()) {
    throw new Error(`Test case ${tc.id} in ${relFile} missing title`);
  }
  if (typeof tc.run !== "function") {
    throw new Error(`Test case ${tc.id} in ${relFile} missing run(ctx) function`);
  }
}

export async function discoverTests(rootDir = E2E_ROOT) {
  const discovered = [];
  const seenIds = new Set();

  for (const sub of DISCOVERY_DIRS) {
    const files = walkTestFiles(join(rootDir, sub)).sort((a, b) => a.localeCompare(b, "en"));
    for (const file of files) {
      const mod = await import(pathToFileURL(file).href);
      const list = Array.isArray(mod.tests)
        ? mod.tests
        : Array.isArray(mod.default)
          ? mod.default
          : null;
      if (!list) {
        throw new Error(`Test module ${relative(rootDir, file)} must export 'tests' or default array`);
      }
      const relFile = relative(REPO_ROOT, file);
      for (const tc of list) {
        validateTestCaseSchema(tc, relFile);
        if (seenIds.has(tc.id)) {
          throw new Error(`Duplicate test id "${tc.id}" found in ${relFile}`);
        }
        seenIds.add(tc.id);
        discovered.push({
          id: tc.id,
          tier: tc.tier,
          features: [...tc.features],
          tags: Array.isArray(tc.tags) ? [...tc.tags] : [],
          file: relFile,
          title: tc.title,
          run: tc.run,
        });
      }
    }
  }
  return discovered;
}

export function filterTests(tests, { tiers = ["all"], grep = null } = {}) {
  const tierSet = new Set(tiers.map(normalizeTierToken));
  let filtered = tests;

  if (!tierSet.has("all")) {
    filtered = filtered.filter((t) => {
      const normalizedTier = normalizeTierToken(t.tier);
      if (tierSet.has(normalizedTier)) return true;
      if (tierSet.has("dim9")) {
        const hasDim9Tag = (t.tags || []).some((tag) => {
          const norm = normalizeTierToken(tag);
          return norm === "dim9";
        });
        const inDim9Folder = t.file.includes("/dimension9/") || t.file.includes("dim9");
        return normalizedTier === "dim9" || hasDim9Tag || inDim9Folder;
      }
      return false;
    });
  }

  if (grep) {
    let rx;
    try {
      rx = new RegExp(grep, "i");
    } catch (err) {
      throw new Error(`Invalid grep regex "${grep}": ${err.message}`);
    }
    filtered = filtered.filter(
      (t) => rx.test(t.id) || rx.test(t.title) || t.features.some((f) => rx.test(f)),
    );
  }
  return filtered;
}

function loadFixtureJson(relPath) {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relPath), "utf8"));
}

async function runSelfCheckSuite() {
  const results = [];

  async function check(id, title, fn) {
    const t0 = Date.now();
    try {
      const detail = await fn();
      results.push({
        id,
        tier: "self-check",
        features: ["E2E-M1"],
        status: "passed",
        durationMs: Date.now() - t0,
        title,
        detail: detail ?? null,
      });
    } catch (err) {
      results.push({
        id,
        tier: "self-check",
        features: ["E2E-M1"],
        status: "failed",
        durationMs: Date.now() - t0,
        title,
        error: err instanceof Error ? err.stack || err.message : String(err),
      });
    }
  }

  // 1. Test discovery & CLI/filter validation
  await check("SC-01-DISCOVERY", "Discover registered tier tests cleanly & validate CLI/tier/grep rules", async () => {
    const discovered = await discoverTests();
    assert.ok(Array.isArray(discovered));
    const sample = [
      { id: "T1-A", tier: 1, features: ["F1"], tags: [], file: "tests/e2e/tier1/a.test.mjs", title: "Alpha", run: async () => {} },
      { id: "T4-D9", tier: 4, features: ["F25"], tags: ["dim9"], file: "tests/e2e/dimension9/d9.test.mjs", title: "Dim9", run: async () => {} },
    ];
    for (const s of sample) validateTestCaseSchema(s, s.file);
    assert.equal(filterTests(sample, { tiers: ["1"] }).length, 1);
    assert.equal(filterTests(sample, { tiers: ["dim9"] }).length, 1);
    assert.equal(filterTests(sample, { tiers: ["dimension9"] }).length, 1);
    assert.equal(filterTests(sample, { grep: "Dim9" }).length, 1);

    assert.throws(() => parseCliArgs(["--tier="]), /empty/i);
    assert.throws(() => parseCliArgs(["--tier=99"]), /Invalid --tier/);
    assert.throws(() => parseCliArgs(["--grep=[invalid"]), /Invalid --grep regex/);
    assert.deepEqual(parseCliArgs(["--tier=dimension9"]).tiers, ["dim9"]);
    return { discoveredCount: discovered.length };
  });

  // 2. Real unit tests of wcag.mjs & helper guards
  await check("SC-02-WCAG-MATH", "WCAG math, boundary rounding, duration parsing & network/HTTP URL helpers", async () => {
    assert.equal(wcag.srgbChannelToLinear(0), 0);
    assert.ok(Math.abs(wcag.srgbChannelToLinear(255) - 1) < 1e-9);
    assert.throws(() => wcag.srgbChannelToLinear(Number.NaN));
    assert.ok(Math.abs(wcag.relativeLuminance("#ffffff") - 1) < 1e-6);
    assert.ok(Math.abs(wcag.relativeLuminance("#000000") - 0) < 1e-6);
    assert.ok(Math.abs(wcag.contrastRatio("#000000", "#ffffff") - 21) < 1e-4);

    // Alpha-over compositing chain: white bg + 0.5 black overlay + 0.5 white surface
    const comp = wcag.compositeBackgroundChain({
      backgroundColor: "#ffffff",
      overlayColor: "#000000",
      overlayAlpha: 0.5,
      surfaceColor: "#ffffff",
      surfaceAlpha: 0.5,
    });
    assert.ok(Math.abs(comp.r - 191.25) < 0.01);

    assert.equal(wcag.pickReadableTextColor("#f8fafc"), "#18181b");
    assert.equal(wcag.pickReadableTextColor("#121417"), "#f8fafc");

    const normalPass = wcag.evaluateContrast("#767676", "#ffffff", { largeText: false });
    assert.equal(normalPass.passes, true);
    const midGray = wcag.evaluateContrast("#8a8a8a", "#ffffff", { largeText: false });
    assert.equal(midGray.passes, false);
    const midGrayLarge = wcag.evaluateContrast("#8a8a8a", "#ffffff", { largeText: true });
    assert.equal(midGrayLarge.passes, true);
    // Boundary #959595 on #ffffff (~2.996:1) must fail and not display ratio >= 3
    const boundary3 = wcag.evaluateContrast("#959595", "#ffffff", { largeText: true });
    assert.equal(boundary3.passes, false);
    assert.ok(boundary3.ratio < 3.0);

    // Case-insensitive duration parsing
    assert.equal(a11y.parseCssDurationMs("0s"), 0);
    assert.equal(a11y.parseCssDurationMs("0.01ms"), 0.01);
    assert.equal(a11y.parseCssDurationMs("180ms, 0.2s"), 200);
    assert.equal(a11y.parseCssDurationMs("100MS"), 100);
    assert.equal(a11y.parseCssDurationMs("0.5S"), 500);

    // Network spy #fragment & exact matching + hostname security checks
    const fakePage = {
      getRequests: () => [
        { url: "http://mangaba.local/mock-covers/m-10.png#frag", resourceType: "Other" },
        { url: "http://localhost.evil.com/leak", resourceType: "XHR" },
      ],
      clearRequests: () => {},
    };
    const spy = networkSpy.createNetworkSpy(fakePage);
    assert.equal(spy.getImageRequests().length, 1);
    assert.equal(spy.wasRequested("m-1.png", { exact: true }), false);
    assert.equal(spy.wasRequested("m-10.png", { exact: true }), true);
    assert.throws(() => security.assertZeroExternalHttpRequests(fakePage), /localhost\.evil\.com/);
  });

  // 3. Real validation of all fixtures
  await check("SC-03-FIXTURES", "Validate default v2, v1 migrations, library/MangaDex seeds, security vectors, miel.zip preset, AI bundles & PNG assets", async () => {
    const defV2 = loadFixtureJson("profiles/default-v2.json");
    validateProfileV2(defV2);
    assert.equal(defV2.theme.accent, "#d17a5f");
    assert.equal(defV2.theme.mode, "light");
    assert.equal(defV2.theme.radius, "lg");
    assert.equal(defV2.theme.font, "sans");
    assert.equal(defV2.theme.background.value, "#faf6f0");
    assert.equal(defV2.sidebar.length, 3);
    assert.equal(defV2.blocks.length, 5);

    const v1 = loadFixtureJson("profiles/v1-legacy.json");
    const v1Expected = loadFixtureJson("profiles/v1-legacy-expected-v2.json");
    assert.deepEqual(migrateProfileV1ToV2(v1), v1Expected);

    const v1Multi = loadFixtureJson("profiles/v1-multi-grid.json");
    const v1MultiExpected = loadFixtureJson("profiles/v1-multi-grid-expected-v2.json");
    assert.deepEqual(migrateProfileV1ToV2(v1Multi), v1MultiExpected);

    const emptyLib = loadFixtureJson("library/empty-local.json");
    assert.equal(emptyLib.manga.length, 0);
    const richNoRatings = loadFixtureJson("library/rich-local-no-ratings.json");
    assert.equal(richNoRatings.manga.length, 28);
    assert.equal(richNoRatings.history.length, 7);
    assert.ok(richNoRatings.description.includes("7 recent history events"));
    assert.equal(Object.keys(richNoRatings.favorites).length, 4);
    const richWithRatings = loadFixtureJson("library/rich-local-with-ratings.json");
    assert.equal(richWithRatings.expectedMeanScore, 9.0);
    const mdSeed = loadFixtureJson("library/mangadex-sync-seed.json");
    assert.equal(mdSeed.mangadex.connected, true);
    const lazySeed = loadFixtureJson("library/lazy-load-covers.json");
    assert.equal(lazySeed.coverUrls.length, 30);

    const secVectors = loadFixtureJson("security/attack-vectors.json");
    assert.ok(secVectors.markdownXss.length >= 10);
    assert.ok(secVectors.cssInjection.length >= 8);

    const mielLayout = loadFixtureJson("custom/miel-3col-layout.json");
    assert.equal(mielLayout.grid.columns.length, 3);
    assert.equal(mielLayout.chrome.type, "retro-window");

    const aiBundles = loadFixtureJson("ai/prompts-and-bundles.json");
    assert.ok(aiBundles.validAiBundle.cssTheme.content.includes(".mangaba-profile-root"));
    assert.ok(aiBundles.maliciousAiBundle.aboutMarkdown.includes("<script>"));

    const brightPng = readFileSync(join(FIXTURES_DIR, "assets/bright-bg.png"));
    const darkPng = readFileSync(join(FIXTURES_DIR, "assets/dark-bg.png"));
    assert.equal(detectRasterImageMagic(brightPng), "image/png");
    assert.equal(detectRasterImageMagic(darkPng), "image/png");

    const oversized = createOversizedPngBuffer();
    assert.equal(oversized.length, MAX_IMAGE_BYTES + 1);
    const boundary = createBoundaryValidPngBuffer();
    assert.equal(boundary.length, MAX_IMAGE_BYTES);
    assert.equal(detectRasterImageMagic(boundary), "image/png");
    assert.equal(detectRasterImageMagic(createFakeExePngBuffer()), null);
    assert.equal(detectRasterImageMagic(createPayloadExeBuffer()), null);
    assert.equal(detectRasterImageMagic(createMaliciousSvgBuffer()), null);
  });

  // 4. Real contract tests of MockBackend (aligned 1:1 with ts-rs bindings & hardened validation)
  await check("SC-04-MOCK-BACKEND-IPC", "MockBackend ts-rs aligned IPC contracts, syncState, CSS escape/scoping & hardened validations", async () => {
    const backend = new MockBackend();

    // Fresh DB -> UserProfilePayload { profile, migratedFromV1, updatedAt }
    const freshPayload = await backend.invoke("get_user_profile");
    assert.equal(freshPayload.migratedFromV1, false);
    assert.equal(typeof freshPayload.updatedAt, "string");
    assert.deepEqual(freshPayload.profile, loadFixtureJson("profiles/default-v2.json"));
    const freshShowcase = await backend.invoke("get_profile_showcase_data");
    assert.equal(freshShowcase.syncState, "local");
    assert.equal(freshShowcase.meanScore, null);
    assert.equal(freshShowcase.avgMinutesPerChapter, 8);
    assert.equal(freshShowcase.isEstimated, true);
    assert.ok(Array.isArray(freshShowcase.mangaByStatus.recentCompleted));

    // v1 -> v2 migration sets migratedFromV1: true on first load, false on second load
    backend.v1MultiGridSeed();
    const migrated = await backend.invoke("get_user_profile");
    assert.equal(migrated.migratedFromV1, true);
    const secondRead = await backend.invoke("get_user_profile");
    assert.equal(secondRead.migratedFromV1, false);
    const ids = migrated.profile.blocks.map((b) => b.id);
    assert.equal(new Set(ids).size, ids.length);
    const dupGridV1 = {
      blocks: [
        { type: "mangaGrid", source: "reading", limit: 5, columns: 5 },
        { type: "mangaGrid", source: "reading", limit: 5, columns: 5 },
      ],
    };
    const dupMigrated = migrateProfileV1ToV2(dupGridV1);
    assert.deepEqual(dupMigrated.blocks.map((b) => b.id), ["reading", "reading-2"]);

    // Rich library with vs without ratings & strictly 3 recentUpdates (ProfileRecentUpdate shape)
    backend.richLibraryNoRatings();
    const noRatingShowcase = await backend.invoke("get_profile_showcase_data");
    assert.equal(noRatingShowcase.meanScore, null);
    assert.equal(noRatingShowcase.recentUpdates.length, 3);
    assert.ok(noRatingShowcase.recentUpdates[0].mangaTitle);
    assert.equal(noRatingShowcase.recentUpdates[0].updateKind, "chapter");
    assert.ok(noRatingShowcase.achievements.some((a) => a.unlocked));
    assert.equal(noRatingShowcase.syncState, "local");
    assert.ok(noRatingShowcase.favorites.manga[0].targetId);

    // set_manga_reading_status command
    await backend.invoke("set_manga_reading_status", { mangaId: "m-read-01", status: "completed" });
    const afterStatusShowcase = await backend.invoke("get_profile_showcase_data");
    assert.equal(afterStatusShowcase.recentUpdates[0].updateKind, "status");
    assert.equal(afterStatusShowcase.recentUpdates[0].readingStatus, "completed");

    backend.richLibraryWithRatings();
    const ratedShowcase = await backend.invoke("get_profile_showcase_data");
    assert.equal(ratedShowcase.meanScore, 9.0);

    // MangaDex pre-sync vs post-sync syncState
    backend.mangaDexConnected({ synced: false });
    const preSyncShowcase = await backend.invoke("get_profile_showcase_data");
    assert.equal(preSyncShowcase.syncState, "local");
    const syncRes = await backend.invoke("sync_mangadex_profile");
    assert.equal(syncRes.syncState, "mangadex");
    assert.equal(syncRes.synced, true);
    assert.equal(typeof syncRes.syncedFollows, "number");
    assert.equal(typeof syncRes.syncedAt, "string");
    const postSyncShowcase = await backend.invoke("get_profile_showcase_data");
    assert.equal(postSyncShowcase.syncState, "mangadex");

    // Hardened profile validations
    await assert.rejects(() => backend.invoke("save_user_profile", {}), /requires non-null data/);
    await assert.rejects(
      () => backend.invoke("import_user_profile_json", { rawJson: "{}" }),
      /Empty or unrecognizable/,
    );
    await assert.rejects(
      () => backend.invoke("import_user_profile_json", { rawJson: JSON.stringify({ schemaVersion: 3 }) }),
      /Unsupported schemaVersion/,
    );

    const badCoverBlur = loadFixtureJson("profiles/default-v2.json");
    badCoverBlur.banner = { type: "cover-blur", src: "javascript:alert(1)", position: "center" };
    await assert.rejects(() => backend.invoke("save_user_profile", { data: badCoverBlur }), /Unsafe banner\.src/);

    const badQuoteAvatar = loadFixtureJson("profiles/default-v2.json");
    badQuoteAvatar.avatar.src = 'https://evil.com/a.png" onerror="alert(1)';
    await assert.rejects(() => backend.invoke("save_user_profile", { data: badQuoteAvatar }), /Unsafe avatar\.src/);

    const badAssetTrav = loadFixtureJson("profiles/default-v2.json");
    badAssetTrav.theme.background.image = "asset://profile-custom/assets/../../etc/passwd";
    await assert.rejects(() => backend.invoke("save_user_profile", { data: badAssetTrav }), /Unsafe background\.image/);

    const badBgValue = loadFixtureJson("profiles/default-v2.json");
    badBgValue.theme.background.value = "red; background-image: url(http://evil.com/x.png)";
    await assert.rejects(() => backend.invoke("save_user_profile", { data: badBgValue }), /disallowed CSS/);

    const badCustomName = loadFixtureJson("profiles/default-v2.json");
    badCustomName.customization = { activeTheme: "../../evil.css" };
    await assert.rejects(() => backend.invoke("save_user_profile", { data: badCustomName }), /Unsafe customization/);

    // Image import: Uint8Array support, magic/ext mismatch, >5MB, spoof, boundary
    const validPng = readFileSync(join(FIXTURES_DIR, "assets/bright-bg.png"));
    const u8Import = await backend.invoke("import_profile_image", {
      filename: "u8-ok.png",
      bytes: new Uint8Array(validPng),
    });
    assert.equal(u8Import.mimeType, "image/png");
    assert.ok(u8Import.relativePath.startsWith("profile-custom/assets/"));
    assert.ok(u8Import.dataUrl.startsWith("data:image/png;base64,"));

    const fakeJpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    await assert.rejects(
      () => backend.invoke("import_profile_image", { filename: "spoofed.png", bytes: fakeJpegHeader }),
      /does not match/,
    );
    await assert.rejects(
      () => backend.invoke("import_profile_image", { filename: "big.png", bytes: createOversizedPngBuffer() }),
      /5 MB/,
    );
    await assert.rejects(
      () => backend.invoke("import_profile_image", { filename: "fake.png", bytes: createFakeExePngBuffer() }),
      /magic/i,
    );
    await assert.rejects(
      () => backend.invoke("import_profile_image", { filename: "malicious.svg", bytes: createMaliciousSvgBuffer() }),
      /disallowed/i,
    );
    await assert.rejects(
      () => backend.invoke("import_profile_image", { filename: "payload.exe", bytes: createPayloadExeBuffer() }),
      /disallowed/i,
    );
    const ok5mb = await backend.invoke("import_profile_image", {
      filename: "boundary.png",
      bytes: createBoundaryValidPngBuffer(),
    });
    assert.equal(ok5mb.sizeBytes, MAX_IMAGE_BYTES);

    // CSS sanitizer hex-escape & single-line @media tests
    const nastyCss = [
      "@\\69mport 'https://evil.com/a.css';",
      ".a { width: \\65xpression(alert(1)); background: u\\0072l(http://evil.com/x.png); }",
      ".b { background: url(j\\61vascript:alert(1)); background-image: url(data:image/svg+xml,<svg/>); }",
      "@media (min-width: 1px) { body { display: none; } }",
    ].join("\n");
    const sanitizedCss = sanitizeCustomCss(nastyCss);
    assert.ok(!/@import/i.test(sanitizedCss));
    assert.ok(!/expression\s*\(/i.test(sanitizedCss));
    assert.ok(!/http:\/\//i.test(sanitizedCss));
    assert.ok(!/javascript:/i.test(sanitizedCss));
    assert.ok(!/data:image\/svg\+xml/i.test(sanitizedCss));
    assert.ok(sanitizedCss.includes("@media (min-width: 1px)") && sanitizedCss.includes(".mangaba-profile-root { display: none; }"));

    // Custom file catalog + read_profile_custom_file + layout toolbarLinks + delete traversal
    await assert.rejects(
      () => backend.invoke("save_profile_custom_file", { kind: "theme", filename: "../../evil.css", content: ".x{}" }),
      /Unsafe/,
    );
    await assert.rejects(
      () => backend.invoke("delete_profile_custom_file", { kind: "theme", filename: "../evil.css" }),
      /Unsafe/,
    );
    await assert.rejects(
      () =>
        backend.invoke("save_profile_custom_file", {
          kind: "layout",
          filename: "bad-toolbar.json",
          content: JSON.stringify({
            columns: 3,
            chrome: { toolbarLinks: [{ label: "x", url: "javascript:alert(1)" }] },
            slots: [],
          }),
        }),
      /Unsafe toolbarLink/,
    );

    const catalog = await backend.invoke("install_miel_preset");
    assert.ok(catalog.rootDir);
    assert.ok(catalog.tempSkillPath?.includes("mangaba-skills/mangaba-profile-customizer/SKILL.md"));
    assert.ok(catalog.themes.some((t) => t.filename === "miel-retro.css" && t.content === undefined));
    const readCss = await backend.invoke("read_profile_custom_file", { kind: "theme", filename: "miel-retro.css" });
    assert.ok(readCss.includes(".mangaba-profile-root"));

    const skillInfo = await backend.invoke("get_profile_ai_skill");
    assert.ok(skillInfo.tempSkillPath.includes("mangaba-skills/mangaba-profile-customizer/SKILL.md"));
    assert.ok(skillInfo.skillContent.includes("name: mangaba-profile-customizer"));

    const initScript = buildTauriInitScript({ uiLanguage: "pt-br", mode: "mock" });
    new Function(initScript);
  });

  // 5. Real Chrome binary + CDP --remote-debugging-pipe smoke & hardened DOM/WCAG/A11y/16-tab probes
  await check("SC-05-CDP-HARNESS-SMOKE", "HARNESS SMOKE ONLY: Chrome CDP pipe, hardened DOM/WCAG/A11y helpers & 16-tab sequential probe", async () => {
    const bin = resolveChromeBinary();
    const browser = await CdpBrowser.launch();
    try {
      const page = await browser.newPage();
      const backend = new MockBackend().richLibraryNoRatings();
      const ipc = await attachTauriIpcAdapter(page, backend, { uiLanguage: "pt-br", mode: "mock" });

      await a11y.setViewportPreset(page, "mobile");
      await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });

      const hasDist = existsSync(join(REPO_ROOT, "dist/index.html"));
      await page.goto(hasDist ? "http://mangaba.local/" : "about:blank");

      const probe = await page.evaluate(async () => {
        const hasTauri = "__TAURI_INTERNALS__" in window;
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        const width = window.innerWidth;
        const payload = await window.__TAURI_INTERNALS__.invoke("get_user_profile");
        const showcase = await window.__TAURI_INTERNALS__.invoke("get_profile_showcase_data");
        return {
          hasTauri,
          reduced,
          dark,
          width,
          schemaVersion: payload.profile.schemaVersion,
          syncState: showcase.syncState,
          title: document.title,
        };
      });

      assert.equal(probe.hasTauri, true);
      assert.equal(probe.reduced, true);
      assert.equal(probe.dark, true);
      assert.equal(probe.width, 390);
      assert.equal(probe.schemaVersion, 2);
      assert.equal(probe.syncState, "local");
      assert.ok(ipc.getCalls().length >= 2);
      await page.close();

      // Verify hardened browser helpers reject broken implementations & bypass vectors
      const helperPage = await browser.newPage();
      await helperPage.goto("about:blank");
      await helperPage.evaluate(() => {
        document.body.innerHTML = `
          <div class="mangaba-profile-root">
            <div role="tablist">
              <button role="tab" aria-selected="true">T1</button>
              <button role="tab" aria-selected="false">T2</button>
            </div>
            <div role="tabpanel">Panel 1</div>
            <div id="alpha-fg" style="color: rgba(0, 0, 0, 0.15); background: #ffffff;">Low Alpha</div>
            <div id="grad-bg" style="color: #222222; background-image: linear-gradient(180deg, #000000, #111111);">Grad</div>
            <div class="profile-about-markdown"><svg><rect width="10" height="10"/></svg></div>
          </div>
          <img src="&#x01;javascript:alert(1)" srcset="http://evil.example/a.png 1x">
        `;
      });
      await assert.rejects(() => a11y.navigateTabsWithKeyboard(helperPage), /Expected focus on tab index 1/);
      const alphaContrast = await wcag.measureElementContrast(helperPage, "#alpha-fg");
      assert.equal(alphaContrast.passes, false);
      assert.ok(alphaContrast.ratio < 2.0);
      await assert.rejects(() => wcag.measureElementContrast(helperPage, "#grad-bg"), /backgroundImage/);
      await assert.rejects(() => security.auditDomSecurity(helperPage), /Unsafe|<svg>|javascript/i);
      await helperPage.close();

      // 16 sequential newPage() + goto("about:blank") + close() stress check
      for (let i = 0; i < 16; i += 1) {
        const p = await browser.newPage();
        await p.goto("about:blank");
        await p.close();
      }

      return {
        note: "HARNESS_SMOKE_ONLY: Verified Chrome CDP pipe, Fetch serving, media emulation, Tauri IPC bridge, hardened helpers, and 16-tab stress loop. Live Mangaba profile UI tests await M6 Phase 1.",
        chromeKind: bin.kind,
        chromePath: bin.path,
        distPresent: hasDist,
        probe,
      };
    } finally {
      await browser.close();
    }
  });

  return results;
}

async function runLiveSuite(opts) {
  if (opts.build) {
    const buildRes = spawnSync("npm", ["run", "build"], {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });
    if (buildRes.status !== 0) {
      throw new Error(`npm run build failed with exit code ${buildRes.status}`);
    }
  }

  const allTests = await discoverTests();
  const selected = filterTests(allTests, { tiers: opts.tiers, grep: opts.grep });

  if (selected.length === 0) {
    return [];
  }

  const browser = await CdpBrowser.launch();
  const results = [];
  try {
    for (const tc of selected) {
      const t0 = Date.now();
      const page = await browser.newPage();
      const backend = new MockBackend();
      const ipc = await attachTauriIpcAdapter(page, backend);
      try {
        await tc.run({
          page,
          backend,
          ipc,
          fixturesDir: FIXTURES_DIR,
          helpers: {
            wcag,
            networkSpy,
            a11y,
            security,
            appDriver,
          },
        });
        results.push({
          id: tc.id,
          tier: tc.tier,
          features: tc.features,
          file: tc.file,
          title: tc.title,
          status: "passed",
          durationMs: Date.now() - t0,
        });
      } catch (err) {
        results.push({
          id: tc.id,
          tier: tc.tier,
          features: tc.features,
          file: tc.file,
          title: tc.title,
          status: "failed",
          durationMs: Date.now() - t0,
          error: err instanceof Error ? err.stack || err.message : String(err),
        });
      } finally {
        await page.close().catch(() => {});
      }
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const startedAt = Date.now();

  if (opts.list) {
    const all = await discoverTests();
    const filtered = filterTests(all, { tiers: opts.tiers, grep: opts.grep }).map((t) => ({
      id: t.id,
      tier: t.tier,
      features: t.features,
      tags: t.tags,
      file: t.file,
      title: t.title,
    }));
    if (opts.json) {
      console.log(JSON.stringify({ mode: "list", tierFilter: opts.tiers, total: filtered.length, tests: filtered }, null, 2));
    } else {
      console.log(`Discovered ${filtered.length} E2E test(s) (tierFilter=${opts.tiers.join(",")}):`);
      for (const t of filtered) {
        console.log(`  [${t.tier}] ${t.id} (${t.features.join(",")}) - ${t.title} [${t.file}]`);
      }
    }
    return;
  }

  const results =
    opts.mode === "self-check" ? await runSelfCheckSuite() : await runLiveSuite(opts);

  const passed = results.filter((r) => r.status === "passed").length;
  const failed = results.filter((r) => r.status === "failed").length;
  const skipped = results.filter((r) => r.status === "skipped").length;
  const report = {
    mode: opts.mode,
    tierFilter: opts.tiers,
    total: results.length,
    passed,
    failed,
    skipped,
    durationMs: Date.now() - startedAt,
    results,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[mangaba-e2e] mode=${report.mode} total=${report.total} passed=${report.passed} failed=${report.failed} (${report.durationMs}ms)`,
    );
    for (const r of results) {
      console.log(`  ${r.status.toUpperCase()} ${r.id}: ${r.title} (${r.durationMs}ms)`);
      if (r.error) console.error(`    ${r.error}`);
    }
  }

  if (failed > 0) {
    process.exitCode = 1;
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.stack || err.message : String(err));
    process.exitCode = 1;
  });
}
