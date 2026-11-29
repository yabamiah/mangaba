// Keep the catalog language when returning from the reader in this session.
export const selectedChapterLanguages = new Map<string, string>();

export function chapterLanguageLabel(code: string, locale: string) {
  try {
    const tag =
      code === 'zh-ro'
        ? 'zh-Latn'
        : code === 'ja-ro'
          ? 'ja-Latn'
          : code === 'ko-ro'
            ? 'ko-Latn'
            : code;
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(
      code === 'es-la' ? 'es-419' : tag
    );
    return name ?? code;
  } catch {
    return code;
  }
}
