import { invoke } from '@tauri-apps/api/core';
import { Archive } from 'libarchive.js';

const image = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const archiveFile = /\.(cbz|cbr|zip|epub)$/i;
const compare = new Intl.Collator(undefined, { numeric: true }).compare;
type ChapterFiles = { title: string; files: File[] };

async function textPages(text: string): Promise<File[]> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('Não foi possível preparar o texto do EPUB.');
  ctx.font = '32px serif';
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? line + ' ' + word : word;
    if (line && ctx.measureText(candidate).width > 840) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  const pages: File[] = [];
  for (let start = 0; start < lines.length; start += 28) {
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 960, 1440);
    ctx.fillStyle = 'black';
    lines
      .slice(start, start + 28)
      .forEach((value, index) => ctx.fillText(value, 60, 80 + index * 47, 840));
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((value) => (value ? resolve(value) : reject(Error('Página EPUB inválida'))))
    );
    pages.push(new File([blob], 'texto.png', { type: 'image/png' }));
  }
  return pages;
}

async function readArchive(file: File) {
  Archive.init({ workerUrl: '/archive/worker-bundle.js' });
  const reader = await Archive.open(file);
  const entries = new Map<string, File>();
  try {
    if (await reader.hasEncryptedData()) throw Error('Arquivo protegido por senha.');
    await reader.extractFiles();
    for (const { file: entry, path } of await reader.getFilesArray()) {
      if (entry instanceof File && !/(^|\/)[._]/.test(path + entry.name))
        entries.set(path + entry.name, entry);
    }
  } finally {
    await reader.close();
  }
  let title = file.name.replace(/\.[^.]+$/, '');
  let author: string | undefined;
  let pages: File[] = [];
  if (/\.epub$/i.test(file.name)) {
    const xml = async (path: string) => {
      const entry = entries.get(path);
      if (!entry) throw Error('Recurso ausente no EPUB: ' + path);
      return new DOMParser().parseFromString(await entry.text(), 'application/xml');
    };
    const resolve = (base: string, href: string) =>
      decodeURIComponent(new URL(href, new URL(base, 'https://epub.local/')).pathname.slice(1));
    const opf = (await xml('META-INF/container.xml'))
      .querySelector('rootfile')
      ?.getAttribute('full-path');
    if (!opf) throw Error('EPUB sem catálogo.');
    const doc = await xml(opf);
    title = doc.getElementsByTagNameNS('*', 'title')[0]?.textContent || title;
    author = doc.getElementsByTagNameNS('*', 'creator')[0]?.textContent || undefined;
    const manifest = new Map(
      Array.from(doc.querySelectorAll('manifest > item'), (item) => [
        item.id,
        resolve(opf, item.getAttribute('href') || ''),
      ])
    );
    for (const ref of doc.querySelectorAll('spine > itemref')) {
      const path = manifest.get(ref.getAttribute('idref') || '');
      if (!path) continue;
      if (image.test(path)) {
        const entry = entries.get(path);
        if (entry) pages.push(entry);
      } else {
        const page = await xml(path);
        const root = page.querySelector('body') ?? page.documentElement;
        // Kindle panel views repeat the page image for each magnification region.
        for (const link of root.querySelectorAll('[data-app-amzn-magnify]')) {
          let targetId: unknown;
          try {
            targetId = JSON.parse(link.getAttribute('data-app-amzn-magnify') ?? '{}')?.targetId;
          } catch {
            continue;
          }
          if (typeof targetId === 'string') {
            const panel = page.getElementById(targetId);
            if (panel && panel !== root && root.contains(panel)) panel.remove();
          }
        }
        const walker = page.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        let text = '';
        while (walker.nextNode()) {
          const node = walker.currentNode;
          if (
            node.nodeType === Node.TEXT_NODE &&
            !node.parentElement?.closest('style,script,head,title')
          ) {
            text += (node.textContent ?? '') + ' ';
          } else if (node instanceof Element && ['img', 'image'].includes(node.localName)) {
            pages.push(...(await textPages(text)));
            text = '';
            const href =
              node.getAttribute('src') ||
              node.getAttribute('href') ||
              node.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
            const entry = href && entries.get(resolve(path, href));
            if (entry) pages.push(entry);
          }
        }
        pages.push(...(await textPages(text)));
      }
    }
  } else {
    const info = [...entries.keys()].find((key) => /(^|\/)ComicInfo\.xml$/i.test(key));
    if (info) {
      const doc = new DOMParser().parseFromString(
        await entries.get(info)!.text(),
        'application/xml'
      );
      title = doc.querySelector('Title')?.textContent || title;
      author = doc.querySelector('Writer')?.textContent || undefined;
    }
    pages = [...entries.keys()]
      .filter((path) => image.test(path))
      .sort(compare)
      .map((path) => entries.get(path)!);
  }
  if (!pages.length) throw Error('Nenhuma página de imagem em ' + file.name);
  return { title, author, files: pages };
}

export async function thumbnail(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(220, img.width);
    canvas.height = Math.min(400, Math.max(1, Math.round((canvas.width * img.height) / img.width)));
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function importLocalFiles(files: File[], progress: (message: string) => void) {
  const directory = files[0]?.webkitRelativePath.split('/')[0];
  let title = directory || files[0]?.name.replace(/\.[^.]+$/, '');
  let author: string | undefined;
  let cover: string | undefined;
  const chapters: { id: string; title: string; pages: number }[] = [];
  async function stage(ch: ChapterFiles) {
    if (!ch.files.length) return;
    const id = 'local-' + crypto.randomUUID();
    chapters.push({ id, title: ch.title, pages: ch.files.length });
    if (chapters.length === 1 && !cover) cover = await thumbnail(ch.files[0]);
    for (const [index, file] of ch.files.entries()) {
      progress(ch.title + ' · ' + (index + 1) + '/' + ch.files.length);
      await invoke('stage_local_page', await file.arrayBuffer(), {
        headers: { 'x-chapter': id, 'x-page': String(index) },
      });
    }
  }
  try {
    const groups = new Map<string, File[]>();
    const looseImages = files.filter(file => image.test(file.name) &&
      file.webkitRelativePath.split('/').length === 2 && !file.name.startsWith('.'));
    const folderCover = looseImages.length === 1 && files.some(file => archiveFile.test(file.name))
      ? looseImages[0] : undefined;
    if (folderCover) cover = await thumbnail(folderCover);
    for (const file of files) {
      if (file === folderCover) continue;
      const path = file.webkitRelativePath || file.name;
      if (/(^|\/)[._]/.test(path)) continue;
      const key = archiveFile.test(path)
        ? path
        : image.test(path)
          ? path.slice(0, path.lastIndexOf('/') + 1)
          : null;
      if (key === null) continue;
      const group = groups.get(key) ?? [];
      group.push(file);
      groups.set(key, group);
    }
    for (const key of [...groups.keys()].sort(compare)) {
      const group = groups.get(key)!;
      if (archiveFile.test(key)) {
        progress(group[0].name);
        const book = await readArchive(group[0]);
        if (!directory && groups.size === 1) {
          title = book.title;
          author = book.author;
        }
        await stage(book);
      } else {
        await stage({
          title: key.split('/').filter(Boolean).pop() || title,
          files: group.sort((a, b) => compare(a.name, b.name)),
        });
      }
    }
    if (!chapters.length)
      throw Error('Selecione uma pasta com imagens ou um arquivo CBZ, CBR, ZIP ou EPUB.');
    return await invoke<string>('finish_local_import', { title, author, cover, chapters });
  } catch (error) {
    await invoke('discard_local_import', { chapters: chapters.map((ch) => ch.id) });
    throw error;
  }
}
