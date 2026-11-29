const assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    for (const [layout, rtl, w] of [
      ['single', false, 1280],
      ['double', true, 1280],
      ['double', false, 1280],
      ['scroll', false, 390],
    ]) {
      const p = await b.newPage({
        viewport: { width: w, height: 800 },
        hasTouch: w === 390,
        deviceScaleFactor: 2,
        reducedMotion: 'reduce',
      });
      await p.route('**/audit.html', (r) =>
        r.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div>',
        })
      );
      let broken = true;
      const requests = new Set();
      p.on('request', (request) => requests.add(new URL(request.url()).pathname));
      const scan = Buffer.from(
        await p.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = 800;
          c.height = 3200;
          const ctx = c.getContext('2d');
          ctx.fillStyle = 'white';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.fillStyle = '#808080';
          ctx.fillRect(50, 50, 700, 1500);
          for (let y = 64; y < 1500; y += 4) {
            ctx.fillStyle = y % 8 ? '#111' : '#555';
            ctx.fillRect(60, y, 680, 1);
          }
          return c.toDataURL('image/png').split(',')[1];
        }),
        'base64'
      );
      await p.route('**/page/*.png', (r) =>
        r.fulfill({
          status: broken && r.request().url().endsWith('/32.png') ? 404 : 200,
          contentType: 'image/png',
          body: broken && r.request().url().endsWith('/32.png') ? '' : scan,
        })
      );
      await p.goto('http://127.0.0.1:4391/audit.html');
      const mount = () =>
        p.evaluate(
          async ([layout, rtl]) => {
            // Install the React refresh preamble used by Vite.
            const { default: refresh } = await import('/@react-refresh');
            refresh.injectIntoGlobalHook(window);
            window.$RefreshReg$ = () => {};
            window.$RefreshSig$ = () => (type) => type;
            window.__vite_plugin_react_preamble_installed__ = true;
            await import('/packages/ui/dist/styles/index.css');
            await import('/src/styles/app.css');
            await import('/src/i18n.ts');
            window.__TAURI_INTERNALS__ = {
              invoke: async (command, args) => {
                if (command !== 'save_manga_preferences') throw new Error(command);
                const copy = JSON.parse(JSON.stringify(args.preferences));
                localStorage.setItem(
                  'audit.profile',
                  JSON.stringify({ ...copy, has_manga_override: true })
                );
              },
            };
            const { api } = await import('/src/lib/api.ts');
            Object.assign(api, {
              getSettings: async () => ({
                reader_layout: layout,
                reader_mode: rtl ? 'rtl' : 'ltr',
              }),
              getChapterPages: async () => {
                if (window.failChapter) throw new Error('offline');
                return Array.from(
                  { length: 110 },
                  (_, i) => location.origin + '/page/' + i + '.png'
                );
              },
              getReadingProgress: async () => ({
                page_index:
                  layout === 'scroll' ? Number(localStorage.getItem('audit.progress') ?? 60) : 0,
              }),

              saveReadingProgress: async (_, i) => {
                (window.writes ??= []).push(i);
                window.saved = i;
                localStorage.setItem('audit.progress', String(i));
              },
              markChapterRead: async () => {},
              getChapters: async () => [{ id: 'audit', page_offset: 1 }],
              resolveReaderPreferences: async () =>
                JSON.parse(localStorage.getItem('audit.profile')),
              updateSettings: async (patch) => {
                window.globalWrites = (window.globalWrites ?? 0) + 1;
                Object.assign((window.globalSettings ??= {}), patch);
              },
            });
            const { ReaderPage } = await import('/src/pages/Reader.tsx');
            const React = (await import('/node_modules/.vite/deps/react.js')).default;
            const dom = (await import('/node_modules/.vite/deps/react-dom_client.js')).default;
            const root = dom.createRoot(document.querySelector('#root'));
            let key = 0;
            window.remount = () =>
              root.render(
                React.createElement(ReaderPage, {
                  key: ++key,
                  chapterId: 'audit',
                  mangaId: 'test',
                  onOpenLibrary: () => (window.library = true),
                  onBack: () => (window.exited = true),
                })
              );
            window.remount();
          },
          [layout, rtl]
        );
      await mount();
      await p.waitForSelector(
        layout === 'scroll' ? '[data-page-index="60"] img[src]' : '[data-page-index] img[src]'
      );
      await p.waitForTimeout(3100);
      const counter = () => p.locator('.mangaba-page-counter').textContent();
      console.log(
        layout,
        await counter(),
        await p.evaluate(() => ({
          saved: window.saved,
          nodes: document.querySelectorAll('[data-page-index]').length,
          scroll: document.querySelector('.mangaba-reader-body').scrollTop,
          toolbar: getComputedStyle(document.querySelector('.mangaba-reader-topbar')).opacity,
        }))
      );
      if (layout === 'single') {
        const cropCases = await p.evaluate(async () => {
          const { detectCropInsets } = await import('/src/lib/readerCanvas.ts');
          const canvas = document.createElement('canvas');
          canvas.width = 200;
          canvas.height = 300;
          const ctx = canvas.getContext('2d'),
            result = [];
          for (const margin of ['white', 'black', null]) {
            ctx.fillStyle = margin ?? '#777';
            ctx.fillRect(0, 0, 200, 300);
            ctx.fillStyle = '#777';
            ctx.fillRect(20, 30, 160, 240);
            const page = new Image();
            page.src = canvas.toDataURL();
            await page.decode();
            result.push(detectCropInsets(page));
          }
          return result;
        });
        for (const crop of cropCases.slice(0, 2)) {
          for (const side of ['left', 'right', 'top', 'bottom']) assert.equal(crop[side], 10);
        }
        assert.equal(cropCases[2], null);
        const screenshot = (await p.screenshot()).toString('base64');
        const comparison = await p.evaluate(async (png) => {
          const original = document.querySelector('[data-page-index] img');
          const captured = new Image();
          captured.src = 'data:image/png;base64,' + png;
          await captured.decode();
          const reference = document.createElement('canvas');
          const actual = document.createElement('canvas');
          reference.width = actual.width = captured.width;
          reference.height = actual.height = captured.height;
          const ref = reference.getContext('2d'),
            out = actual.getContext('2d');
          out.drawImage(captured, 0, 0);
          const rect = original.getBoundingClientRect(),
            dpr = devicePixelRatio;
          const scale = Math.min(
            rect.width / original.naturalWidth,
            rect.height / original.naturalHeight
          );
          const w = scale * original.naturalWidth * dpr,
            h = scale * original.naturalHeight * dpr;
          const x = (rect.left + rect.width / 2) * dpr - w / 2,
            y = (rect.top + rect.height / 2) * dpr - h / 2;
          ref.drawImage(original, x, y, w, h);
          const sample = [
            Math.ceil(x + 5),
            Math.ceil(y + 5),
            Math.floor(w - 10),
            Math.floor(h - 10),
          ];
          const expected = ref.getImageData(...sample).data,
            seen = out.getImageData(...sample).data;
          let sum = 0;
          for (let i = 0; i < expected.length; i += 4) sum += Math.abs(expected[i] - seen[i]);
          return { dpr, pixels: expected.length / 4, meanError: sum / (expected.length / 4) };
        }, screenshot);
        console.log('Raster reference vs viewport', comparison);
        assert.equal(comparison.dpr, 2);
        assert.ok(comparison.meanError < 12);
        for (const dark of [false, true]) {
          const contrast = await p.evaluate(async (dark) => {
            document.documentElement.classList.toggle('dark', dark);
            await new Promise(requestAnimationFrame);
            await new Promise(requestAnimationFrame);
            const ctx = document.createElement('canvas').getContext('2d');
            const luminance = (color) => {
              ctx.fillStyle = color;
              ctx.fillRect(0, 0, 1, 1);
              const c = Array.from(ctx.getImageData(0, 0, 1, 1).data)
                .slice(0, 3)
                .map((v) => v / 255)
                .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
              return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
            };
            const fg = luminance(
              getComputedStyle(document.querySelector('.mangaba-page-counter')).color
            );
            const bg = luminance(
              getComputedStyle(document.querySelector('.mangaba-reader-bottombar')).backgroundColor
            );
            return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
          }, dark);
          console.log('Page counter contrast', dark, contrast);
          assert.ok(contrast >= 4.5);
        }
        await p.evaluate(() => document.documentElement.classList.remove('dark'));
      }
      if (layout === 'single') {
        for (const index of [1, 2, 3]) assert.ok(requests.has('/page/' + index + '.png'));
        const latency = await p.evaluate(async () => {
          const frame = () => new Promise(requestAnimationFrame);
          const a = [];
          for (let i = 1; i <= 20; i++) {
            await new Promise((res, rej) => {
              const im = new Image();
              im.onload = res;
              im.onerror = rej;
              im.src = '/page/' + i + '.png';
            });
            const t = performance.now();
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
            await frame();
            await frame();
            a.push(performance.now() - t);
          }
          return { mean: a.reduce((sum, v) => sum + v, 0) / a.length, max: Math.max(...a) };
        });
        assert.ok(latency.mean < 100, JSON.stringify(latency));
        console.log('20 page turns (ms)', latency);
      }

      assert.equal(
        await p.locator('.mangaba-reader-topbar').evaluate((e) => getComputedStyle(e).opacity),
        '0'
      );
      if (layout === 'single') {
        await p.keyboard.press('s');
        const zone = p.getByLabel(/Área de navegação|Navigation area/);
        await zone.selectOption('15');
        await p.keyboard.press('Escape');
        await p.mouse.click(260, 400);
        assert.equal(await counter(), '21 / 110');
        await p.mouse.move(100, 400);
        await p.mouse.down();
        await p.waitForTimeout(500);
        await p.mouse.up();
        assert.equal(await counter(), '21 / 110', 'Holding the edge must keep the page');
        await p.mouse.click(100, 400);
        assert.equal(await counter(), '20 / 110');
        await p.keyboard.press('ArrowRight');
        await p.keyboard.press('s');
        await zone.selectOption('30');
        await p.keyboard.press('Escape');
        await p.locator('body').click({ position: { x: 640, y: 400 } });
        const initialWidth = await p.locator('[data-page-index]').evaluate((e) => e.offsetWidth);
        for (let z = 0; z < 30; z++) await p.keyboard.press('+');
        await p.waitForFunction(
          (width) => document.querySelector('[data-page-index]').offsetWidth >= width * 7.9,
          initialWidth
        );
        await p.keyboard.press('0');
        await p.waitForFunction(
          (width) => document.querySelector('[data-page-index]').offsetWidth === width,
          initialWidth
        );
        await p.mouse.move(50, 15);
        await p.locator('[aria-label="Corte automático de bordas"]').click();
        const crop = await p.locator('[data-page-index] svg[role="img"]').getAttribute('viewBox');
        const [, , width, height] = crop.split(' ').map(Number);
        assert.ok(width > 0 && width < 800 && height > 0 && height < 3200);
        await p.locator('[aria-label="Filtros visuais e fundo"]').click();
        const canvasBounds = await p.locator('.mangaba-reader-body').boundingBox();
        await p.getByLabel('Brilho', { exact: true }).press('End');
        await p.getByLabel('Escala de cinza', { exact: true }).press('End');
        await p.getByLabel('Inversão de cores', { exact: true }).press('End');
        const filter = await p
          .locator('[data-page-index] svg[role="img"]')
          .evaluate((e) => e.style.filter);
        assert.match(filter, /brightness\(1.5\) grayscale\(100%\) invert\(100%\)/);
        await p.waitForTimeout(2400);
        assert.equal(
          await p.locator('.mangaba-reader-topbar').evaluate((e) => getComputedStyle(e).opacity),
          '1'
        );
        assert.deepEqual(await p.locator('.mangaba-reader-body').boundingBox(), canvasBounds);
        await p.getByRole('button', { name: 'Temática' }).click();
        await p.waitForFunction(
          () =>
            getComputedStyle(document.querySelector('.mangaba-reader-body')).backgroundColor ===
            'rgb(255, 255, 255)'
        );
        assert.equal(
          await p
            .locator('.mangaba-reader-body')
            .evaluate((e) => getComputedStyle(e).backgroundColor),
          'rgb(255, 255, 255)'
        );
        await p.keyboard.press('Escape');
        for (let i = 0; i < 12; i++) await p.keyboard.press('ArrowRight');

        await p.getByRole('button', { name: /Retry image|Tentar novamente/ }).waitFor();
        broken = false;
        await p.getByRole('button', { name: /Retry image|Tentar novamente/ }).click();
        await p.waitForFunction(
          () => document.querySelector('[data-page-index] img')?.naturalWidth === 800
        );
        assert.equal(await counter(), '33 / 110');
        await p.mouse.click(100, 400);
        assert.equal(await counter(), '32 / 110');
        await p.mouse.click(1170, 400);
        assert.equal(await counter(), '33 / 110');
        await p.mouse.click(640, 400);
        assert.equal(await counter(), '33 / 110');
      }
      if (layout === 'single') {
        await p.keyboard.press('s');
        await p.getByRole('button', { name: 'Salvar como padrão para este mangá' }).click();
        await p.waitForFunction(() => !!localStorage.getItem('audit.profile'));
        const globalCount = await p.evaluate(() => window.globalWrites);
        await p.getByLabel('Direção', { exact: true }).selectOption('rtl');
        await p.waitForFunction(
          () => JSON.parse(localStorage.getItem('audit.profile')).direction === 'rtl'
        );
        assert.equal(await p.evaluate(() => window.globalWrites), globalCount);
        await p.keyboard.press('Escape');
        await p.reload();
        await mount();
        await p.waitForSelector('[data-page-index] img', { state: 'attached' });
        await p.keyboard.press('ArrowLeft');
        assert.equal(await counter(), '2 / 110');
        await p.keyboard.press('l');
        assert.ok(await p.evaluate(() => window.library));
      }
      if (layout === 'double') {
        const box = await p.locator('[data-page-index]').boundingBox();
        assert.ok(rtl ? box.x >= 635 : box.x < 40);
        await p.mouse.click(rtl ? 900 : 300, 400);
        assert.equal(await counter(), '1 / 110');
        await p.keyboard.press(rtl ? 'ArrowLeft' : 'ArrowRight');
        assert.equal(await counter(), '2 / 110');
      }
      if (layout === 'scroll') {
        assert.equal(await counter(), '61 / 110');
        assert.deepEqual(await p.evaluate(() => window.writes), [60]);
        assert.ok((await p.locator('[data-page-index] img').count()) <= 9);
        assert.match(
          await p
            .locator('.mangaba-reader-body')
            .evaluate((e) => getComputedStyle(e).scrollSnapType),
          /^y( proximity)?$/
        );
        const surface = p.locator('.mangaba-reader-body');
        const bounds = await surface.boundingBox();
        await p.touchscreen.tap(190, 400);
        await p.waitForFunction(
          () => getComputedStyle(document.querySelector('.mangaba-reader-topbar')).opacity === '1'
        );
        assert.deepEqual(await surface.boundingBox(), bounds);
        await p.touchscreen.tap(190, 400);
        await p.waitForFunction(
          () => getComputedStyle(document.querySelector('.mangaba-reader-topbar')).opacity === '0'
        );
        const sizes = await p
          .locator('.mangaba-reader-topbar button')
          .evaluateAll((nodes) => nodes.map((n) => [n.offsetWidth, n.offsetHeight]));
        assert.ok(
          sizes.every(([w, h]) => w >= 44 && h >= 44),
          JSON.stringify(sizes)
        );
        assert.equal(
          await p
            .locator('.mangaba-reader-topbar')
            .evaluate((e) => getComputedStyle(e).transitionDuration),
          '0s'
        );
        await p.mouse.move(170, 400);
        await p.mouse.wheel(0, 320);
        await p.waitForTimeout(600);
        console.log(
          'intra-page',
          await p.evaluate(() => localStorage.getItem('mangaba.reader.scroll.audit'))
        );
        const before = await p
          .locator('.mangaba-reader-body')
          .evaluate(
            (e) => e.scrollTop - document.querySelector('[data-page-index="60"]').offsetTop
          );
        assert.ok(before > 10);
        await p.reload();
        await mount();
        await p.waitForTimeout(500);
        const after = await p
          .locator('.mangaba-reader-body')
          .evaluate(
            (e) => e.scrollTop - document.querySelector('[data-page-index="60"]').offsetTop
          );
        console.log('Restored vertical offset (px)', before, after);
        assert.ok(Math.abs(before - after) < 3, JSON.stringify({ before, after }));
        assert.equal(await counter(), '61 / 110');
        await p.keyboard.press('Tab');
        const range = p.locator('input[aria-label="Navegar páginas"]');
        await range.focus();
        await p.keyboard.press('ArrowRight');
        const previews = p.locator('.mangaba-reader-bottombar img');
        await p.waitForFunction(
          () => document.querySelectorAll('.mangaba-reader-bottombar img').length === 5
        );
        assert.equal(await previews.count(), 5);
        await p.keyboard.press('End');
        await p.waitForFunction(
          () => document.querySelector('.mangaba-page-counter').textContent === '110 / 110'
        );
        assert.ok((await p.locator('[data-page-index] img').count()) <= 9);
      }
      if (layout === 'single') {
        await p.evaluate(() => {
          window.failChapter = true;
          window.remount();
        });
        const retry = p.getByRole('button', { name: /Retry chapter|Recarregar capítulo/ });
        await retry.waitFor();
        await p.evaluate(() => {
          window.failChapter = false;
        });
        await retry.click();
        await p.waitForSelector('[data-page-index] img[src]', { state: 'attached' });
        assert.equal(await counter(), '1 / 110');
      }
      if (layout === 'scroll') {
        const cdp = await p.context().newCDPSession(p);
        const fingers = (a, b) => [
          { x: a, y: 400, id: 1 },
          { x: b, y: 400, id: 2 },
        ];
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: fingers(140, 240),
        });
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: fingers(90, 290),
        });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.equal(await p.locator('[title="Resetar zoom"]').innerText(), '200%');
        await p.locator('[title="Resetar zoom"]').evaluate((e) => e.click());
        await p.locator('.mangaba-reader-body').evaluate((e) => e.scrollTo(0, 0));
        const timings = await p.evaluate(async () => {
          const body = document.querySelector('.mangaba-reader-body');
          const deltas = [];
          let previous = performance.now();
          for (let i = 0; i < 110; i++) {
            body.scrollTop = document.querySelector('[data-page-index="' + i + '"]').offsetTop;
            await new Promise(requestAnimationFrame);
            const now = performance.now();
            deltas.push(now - previous);
            previous = now;
          }
          deltas.sort((a, b) => a - b);
          return { p95: deltas[104], max: deltas[109] };
        });
        console.log('110 scroll positions, frame intervals (ms)', timings);
        assert.ok(timings.p95 < 50 && timings.max < 100, JSON.stringify(timings));
      }
      await p.keyboard.press('Escape');
      assert.equal(await p.evaluate(() => !!window.exited), true);
      console.log('PASS', layout, rtl);
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
