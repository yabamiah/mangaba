import type { FollowedManga, MangaResult, MangaTag } from "../../lib/bindings";

interface GenreTranslation {
  pt: string;
  ptPhrase: string;
  en: string;
  enPhrase: string;
}

const GENRE_TRANSLATIONS: Record<string, GenreTranslation> = {
  action: { pt: "Ação", ptPhrase: "ação", en: "Action", enPhrase: "action" },
  adventure: { pt: "Aventura", ptPhrase: "aventura", en: "Adventure", enPhrase: "adventure" },
  "boys' love": { pt: "Boys' Love", ptPhrase: "Boys' Love", en: "Boys' Love", enPhrase: "Boys' Love" },
  comedy: { pt: "Comédia", ptPhrase: "comédia", en: "Comedy", enPhrase: "comedy" },
  crime: { pt: "Policial", ptPhrase: "policial", en: "Crime", enPhrase: "crime" },
  drama: { pt: "Drama", ptPhrase: "drama", en: "Drama", enPhrase: "drama" },
  fantasy: { pt: "Fantasia", ptPhrase: "fantasia", en: "Fantasy", enPhrase: "fantasy" },
  "girls' love": { pt: "Girls' Love", ptPhrase: "Girls' Love", en: "Girls' Love", enPhrase: "Girls' Love" },
  historical: { pt: "Histórico", ptPhrase: "histórico", en: "Historical", enPhrase: "historical" },
  horror: { pt: "Terror", ptPhrase: "terror", en: "Horror", enPhrase: "horror" },
  isekai: { pt: "Isekai", ptPhrase: "Isekai", en: "Isekai", enPhrase: "Isekai" },
  "magical girls": { pt: "Garotas Mágicas", ptPhrase: "garotas mágicas", en: "Magical Girls", enPhrase: "magical girls" },
  mecha: { pt: "Mecha", ptPhrase: "mecha", en: "Mecha", enPhrase: "mecha" },
  medical: { pt: "Médico", ptPhrase: "médico", en: "Medical", enPhrase: "medical" },
  mystery: { pt: "Mistério", ptPhrase: "mistério", en: "Mystery", enPhrase: "mystery" },
  philosophical: { pt: "Filosófico", ptPhrase: "filosófico", en: "Philosophical", enPhrase: "philosophical" },
  psychological: { pt: "Psicologia", ptPhrase: "psicologia", en: "Psychological", enPhrase: "psychological" },
  romance: { pt: "Romance", ptPhrase: "romance", en: "Romance", enPhrase: "romance" },
  "sci-fi": { pt: "Ficção Científica", ptPhrase: "ficção científica", en: "Sci-Fi", enPhrase: "sci-fi" },
  "slice of life": { pt: "Slice of Life", ptPhrase: "Slice of Life", en: "Slice of Life", enPhrase: "Slice of Life" },
  sports: { pt: "Esportes", ptPhrase: "esportes", en: "Sports", enPhrase: "sports" },
  superhero: { pt: "Super-heróis", ptPhrase: "super-heróis", en: "Superhero", enPhrase: "superhero" },
  thriller: { pt: "Suspense", ptPhrase: "suspense", en: "Thriller", enPhrase: "thriller" },
  tragedy: { pt: "Tragédia", ptPhrase: "tragédia", en: "Tragedy", enPhrase: "tragedy" },
  wuxia: { pt: "Wuxia", ptPhrase: "Wuxia", en: "Wuxia", enPhrase: "Wuxia" },
};

export const FALLBACK_MANGADEX_GENRE_TAGS: MangaTag[] = [
  { id: "391b0423-d847-456f-aff0-8b0cfc03066b", name_en: "Action", group: "genre" },
  { id: "87cc87cd-a395-47af-b27a-93258283bbc6", name_en: "Adventure", group: "genre" },
  { id: "4d32cc48-9f00-4cca-9b5a-a399f226f54b", name_en: "Comedy", group: "genre" },
  { id: "b9af3a63-f058-46de-a9a0-e0c13906197a", name_en: "Drama", group: "genre" },
  { id: "cdc58593-87dd-415e-bbc0-2ec27bf404cc", name_en: "Fantasy", group: "genre" },
  { id: "cdad7e68-1419-41dd-bdce-27753074a640", name_en: "Horror", group: "genre" },
  { id: "ee968100-4191-4968-93d3-f82d72be7e46", name_en: "Mystery", group: "genre" },
  { id: "3b60b75c-a2d7-4860-ab56-05f391bbb889", name_en: "Psychological", group: "genre" },
  { id: "423e2eae-a7a2-4a8b-ac03-a8351462d71d", name_en: "Romance", group: "genre" },
  { id: "256c8bd9-4904-4360-bf4f-508a76d67183", name_en: "Sci-Fi", group: "genre" },
  { id: "e5301a23-ebd9-49dd-a0cb-2add944c7fe9", name_en: "Slice of Life", group: "genre" },
  { id: "69964a64-2f90-4d33-beeb-f3ed2875eb4c", name_en: "Sports", group: "genre" },
  { id: "07251805-a27e-4d59-b488-f0bfbec15168", name_en: "Thriller", group: "genre" },
  { id: "f8f62932-27da-4fe4-8ee1-6779a8c5edba", name_en: "Tragedy", group: "genre" },
];

export interface RecommendationItem {
  manga: MangaResult;
  genre: MangaTag;
  reason: string;
}

export function normalizeTagName(name: string): string {
  return name.trim().toLowerCase();
}

export function isEnglishLocale(locale: string): boolean {
  return locale.trim().toLowerCase().startsWith("en");
}

export function genreDisplayLabel(nameEn: string, locale = "pt-br"): string {
  const entry = GENRE_TRANSLATIONS[normalizeTagName(nameEn)];
  if (!entry) return nameEn;
  return isEnglishLocale(locale) ? entry.en : entry.pt;
}

export function genreReasonPhrase(nameEn: string, locale = "pt-br"): string {
  const entry = GENRE_TRANSLATIONS[normalizeTagName(nameEn)];
  if (!entry) return nameEn.trim().toLowerCase();
  return isEnglishLocale(locale) ? entry.enPhrase : entry.ptPhrase;
}

export function formatRecommendationReason(nameEn: string, locale = "pt-br"): string {
  const phrase = genreReasonPhrase(nameEn, locale);
  return isEnglishLocale(locale) ? `Because you read ${phrase}` : `Porque você lê ${phrase}`;
}

export function extractGenreTags(catalogTags: MangaTag[]): MangaTag[] {
  return catalogTags
    .filter((tag) => tag.group === "genre" && tag.id && tag.name_en)
    .sort((a, b) => a.name_en.localeCompare(b.name_en, "en"));
}

export function resolveTopLibraryGenres(
  followed: FollowedManga[],
  catalogTags: MangaTag[],
  maxGenres = 2,
  locale = "pt-br",
): MangaTag[] {
  const genreByKey = new Map<string, MangaTag>();
  for (const tag of catalogTags) {
    if (tag.group !== "genre") continue;
    const key = normalizeTagName(tag.name_en);
    if (key && !genreByKey.has(key)) {
      genreByKey.set(key, tag);
    }
  }

  const counts = new Map<string, { tag: MangaTag; count: number }>();
  for (const entry of followed) {
    const seenForManga = new Set<string>();
    for (const rawTag of entry.manga.tags ?? []) {
      const key = normalizeTagName(rawTag);
      if (!key || seenForManga.has(key)) continue;
      const resolved = genreByKey.get(key);
      if (!resolved) continue;
      seenForManga.add(key);
      const current = counts.get(resolved.id);
      if (current) {
        current.count += 1;
      } else {
        counts.set(resolved.id, { tag: resolved, count: 1 });
      }
    }
  }

  return [...counts.values()]
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return genreDisplayLabel(a.tag.name_en, locale).localeCompare(
        genreDisplayLabel(b.tag.name_en, locale),
        locale,
      );
    })
    .slice(0, maxGenres)
    .map((entry) => entry.tag);
}

export function interleaveRecommendations(
  perGenreResults: Array<{ genre: MangaTag; items: MangaResult[] }>,
  savedMangaIds: Set<string>,
  limit = 6,
  locale = "pt-br",
): RecommendationItem[] {
  const queues = perGenreResults.map(({ genre, items }) => ({
    genre,
    items: items.filter((item) => !savedMangaIds.has(item.id) && !item.followed),
    cursor: 0,
  }));

  const seenIds = new Set<string>();
  const picked: RecommendationItem[] = [];

  while (picked.length < limit) {
    let advanced = false;
    for (const queue of queues) {
      if (picked.length >= limit) break;
      while (queue.cursor < queue.items.length) {
        const candidate = queue.items[queue.cursor++];
        if (!seenIds.has(candidate.id)) {
          seenIds.add(candidate.id);
          picked.push({
            manga: candidate,
            genre: queue.genre,
            reason: formatRecommendationReason(queue.genre.name_en, locale),
          });
          advanced = true;
          break;
        }
      }
    }
    if (!advanced) break;
  }

  return picked;
}
