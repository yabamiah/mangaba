// Run after npm run build, with Playwright and Chrome available.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(__dirname, '../dist');

async function scenario(browser, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 360, height: 780 } : { width: 1280, height: 800 },
    hasTouch: mobile,
  });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== 'fixture.local') return route.abort();
    const file = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
    return fs.existsSync(file) ? route.fulfill({ path: file }) : route.abort();
  });
  await page.addInitScript(() => {
    localStorage.setItem('mangaba.uiLanguage', 'pt-br');
    window.syncFailure = 'HTTP 429';
    window.emptyCatalog = new URL(location.href).searchParams.has('empty');
    window.calls = [];
    const chapter = (number, id, group) => ({
      id, manga_id: 'series', chapter: String(number), translated_language: 'pt-br',
      scanlator_group: group, volume: '1', read: false, bookmarked: false, pages: 2,
    });
    const items = Array.from({ length: 1101 }, (_, i) => chapter(i + 1, 'c' + (i + 1), 'A'));
    items.push(chapter(1100, 'alternate', 'B'), chapter('1100.5', 'extra', 'A'));
    let complete = false;
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      window.calls.push(command);
      switch (command) {
        case 'get_settings': return { default_language: 'pt-br', theme: 'light' };
        case 'manga_credits': return [['author-1','Ana Silva','author'],['artist-1','João Reis','artist']];
        case 'search_manga':
          window.authorSearch = args.filters;
          return [{id:'other',title:'Outra obra',author:'Ana Silva',status:'completed'}];
        case 'get_manga': return { id: 'series', title: 'Série longa' };
        case 'get_chapter_languages': return ['tr'];
        case 'get_chapters': if (args.language === 'tr') return [chapter(1, 'turkish', 'TR')]; return window.emptyCatalog ? [] : complete ? items : items.slice(0, 500);
        case 'sync_manga_chapters':
          if (window.emptyCatalog && !window.allowSync) await new Promise(resolve => { window.releaseSync = resolve; });
          if (window.syncFailure) throw Error(window.syncFailure);
          complete = true;
          return;
        case 'get_reading_progress': return { page_index: 0 };
        case 'get_chapter_pages': return [];
        case 'get_user_profile': return {};
        default: return null;
      }
    }};
  });
  await page.goto('http://fixture.local/#/page=manga&mangaId=series');
  const input = page.getByLabel('Buscar capítulo');
  const rows = page.locator('.mangaba-chapter-main');
  await page.getByRole('alert').filter({hasText:'429'}).waitFor();
  await input.fill('1100');
  assert.equal(await rows.count(), 0);
  assert.equal(await page.getByText('Nenhum capítulo com esse número').count(), 0);
  await page.evaluate(() => { window.syncFailure = null; });
  await page.getByRole('button', {name:'Tentar novamente'}).click();
  await rows.nth(1).waitFor();
  assert.equal(await input.inputValue(), '1100');
  const calls = await page.evaluate(() => window.calls.length);
  for (const [text, count] of [['11',1],['1100.5',1],[' 1100,5 ',1],['abc',0],['9000',0],['1100',2]]) {
    await input.fill(text);
    assert.equal(await rows.count(), count);
  }
  assert.equal(await page.evaluate(() => window.calls.length), calls);
  assert.equal(await page.getByRole('button',{name:'Marcar todos',exact:true}).count(),0);
  await page.getByRole('button',{name:'Só favoritos'}).click();
  await page.getByRole('button',{name:'Mostrar versões deste capítulo'}).click();
  assert.equal(await rows.count(),2);
  await input.press('Escape');
  assert.equal(await input.inputValue(),'');
  await page.getByRole('button',{name:'Só favoritos'}).click();
  await input.fill('1100');
  await page.getByRole('button',{name:'Limpar busca'}).click();
  assert.equal(await input.inputValue(),'');
  assert.equal(await input.evaluate(el=>el===document.activeElement),true);
  await input.fill('1100');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await rows.filter({hasText:'B ·'}).click();
  assert.match(page.url(), /chapterId=alternate/);
  await page.goto('http://fixture.local/?empty#/page=manga&mangaId=series');
  await page.waitForFunction(() => typeof window.releaseSync === 'function');
  assert.equal(await page.getByText('Nenhum capítulo com esse número').count(), 0);
  await input.fill('42');
  await page.evaluate(() => { window.syncFailure = 'offline'; window.allowSync = true; window.releaseSync(); });
  await page.getByRole('alert').filter({hasText:'offline'}).waitFor();
  await page.evaluate(() => { window.syncFailure = null; });
  await page.getByRole('button',{name:'Tentar novamente'}).click();
  await page.getByText('Nenhum capítulo com esse número').waitFor();
  assert.equal(await input.inputValue(), '42');
  await input.press('Escape');
  assert.equal(await page.getByText('Nenhum capítulo com esse número').count(), 0);
  const turkish = page.getByRole('button', {name: /turco/i});
  await turkish.click();
  await rows.first().click();
  assert.match(page.url(), /chapterId=turkish/);
  await page.goto('http://fixture.local/#/page=manga&mangaId=series');
  await page.getByRole('button',{name:'Ana Silva',exact:true}).click();
  await page.locator('.mangaba-result-title').filter({hasText:'Outra obra'}).waitFor();
  assert.equal(await page.evaluate(()=>window.authorSearch.author_id),'author-1');
  assert.match(page.url(),/creditId=author-1/);
  await page.close();
}
(async () => {
  const browser = await chromium.launch({ channel:'chrome' });
  try { for (const mobile of [false,true]) await scenario(browser,mobile); }
  finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
