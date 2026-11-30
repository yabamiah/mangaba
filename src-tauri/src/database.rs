use crate::models::{
    AppSettings, Category, Chapter, FollowedManga, HistoryEntry, Manga, MangaPreferences,
    ReadingProgress, ResolvedReaderPreferences,
};
use crate::profile_models::{
    normalize_reading_status, ProfileAchievement, ProfileFavoritesByCategory, ProfileMangaCard,
    ProfileRecentUpdate, ProfileShowcaseData, ProfileStatusCounts, UserFavorite,
    ACHIEVEMENT_CHAPTER_TIERS, ACHIEVEMENT_REREAD_TIERS, ACHIEVEMENT_STREAK_TIERS,
    CANONICAL_STATUSES,
};
use anyhow::{anyhow, bail, Context, Result};
use chrono::{NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use rusqlite_migration::{Migrations, M};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Database {
    pub(crate) conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn open(path: PathBuf) -> Result<Self> {
        let mut conn = Connection::open(path)?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        migrations().to_latest(&mut conn)?;
        conn.execute_batch("CREATE TEMP TABLE staged_pages(chapter_id TEXT, page_index INTEGER, data BLOB, PRIMARY KEY(chapter_id,page_index))")?;
        let db = Self {
            conn: Arc::new(Mutex::new(conn)),
        };
        db.seed_settings()?;
        Ok(db)
    }

    pub fn add_manga_history(&self, manga_id: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO manga_history (manga_id, accessed_at) VALUES (?1, ?2)
             ON CONFLICT(manga_id) DO UPDATE SET accessed_at=excluded.accessed_at",
            params![manga_id, now],
        )?;
        Ok(())
    }

    pub fn clear_history(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM manga_history", [])?;
        conn.execute("DELETE FROM reading_history", [])?;
        Ok(())
    }

    pub fn last_reading_position(&self) -> Result<Option<crate::models::LastReadingPosition>> {
        let conn = self.conn.lock().unwrap();
        Ok(conn
            .query_row(
                "SELECT m.id, c.id, m.title, p.page_index FROM reading_progress p
             JOIN chapters c ON c.id = p.chapter_id JOIN manga m ON m.id = c.manga_id
             ORDER BY p.updated_at DESC, p.rowid DESC LIMIT 1",
                [],
                |row| {
                    Ok(crate::models::LastReadingPosition {
                        manga_id: row.get(0)?,
                        chapter_id: row.get(1)?,
                        title: row.get(2)?,
                        page: row.get(3)?,
                    })
                },
            )
            .optional()?)
    }

    pub fn get_history(&self) -> Result<Vec<HistoryEntry>> {
        let conn = self.conn.lock().unwrap();

        let mut stmt_accessed = conn.prepare(
            "SELECT m.id, m.title, m.description, m.author, m.cover_art_id, m.cover_filename, m.cover_url,
             m.status, m.original_language, m.created_at, m.updated_at,
             m.mal_id, m.mal_score, m.mal_status, EXISTS(SELECT 1 FROM followed_manga f WHERE f.manga_id = m.id), mh.accessed_at, m.tags_json AS tags_json
             FROM manga_history mh
             JOIN manga m ON m.id = mh.manga_id
             ORDER BY mh.accessed_at DESC LIMIT 100"
        )?;

        let accessed_iter = stmt_accessed.query_map([], |row| {
            Ok(HistoryEntry {
                manga: manga_from_row(row)?,
                chapter: None,
                accessed_at: row.get(15)?,
                entry_type: "accessed".to_string(),
            })
        })?;
        let mut history: Vec<HistoryEntry> = accessed_iter.collect::<rusqlite::Result<_>>()?;

        let mut stmt_read = conn.prepare(
            "SELECT m.id, m.title, m.description, m.author, m.cover_art_id, m.cover_filename, m.cover_url,
             m.status, m.original_language, m.created_at, m.updated_at,
             m.mal_id, m.mal_score, m.mal_status, EXISTS(SELECT 1 FROM followed_manga f WHERE f.manga_id = m.id),
             c.id, c.manga_id, c.volume, c.chapter, c.title, c.translated_language, c.scanlator_group, c.external_url,
             c.publish_at, c.readable_at, c.pages, c.read, 0, rh.completed_at
             FROM reading_history rh
             JOIN chapters c ON c.id = rh.chapter_id
             JOIN manga m ON m.id = c.manga_id
             ORDER BY rh.completed_at DESC LIMIT 200"
        )?;

        let read_iter = stmt_read.query_map([], |row| {
            let manga = Manga {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                author: row.get(3)?,
                cover_art_id: row.get(4)?,
                cover_filename: row.get(5)?,
                cover_url: row.get(6)?,
                status: row.get(7)?,
                original_language: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
                mal_id: row.get(11)?,
                mal_score: row.get(12)?,
                mal_status: row.get(13)?,
                followed: row.get::<_, i64>(14)? == 1,
                tags: Vec::new(),
            };

            let chapter = Chapter {
                id: row.get(15)?,
                manga_id: row.get(16)?,
                volume: row.get(17)?,
                chapter: row.get(18)?,
                title: row.get(19)?,
                translated_language: row.get(20)?,
                scanlator_group: row.get(21)?,
                external_url: row.get(22)?,
                publish_at: row.get(23)?,
                readable_at: row.get(24)?,
                pages: row.get(25)?,
                read: row.get::<_, i64>(26)? == 1,
                is_new: row.get::<_, i64>(27)? == 1,
                bookmarked: false,
                page_offset: 0,
            };

            Ok(HistoryEntry {
                manga,
                chapter: Some(chapter),
                accessed_at: row.get(28)?,
                entry_type: "read".to_string(),
            })
        })?;

        let read_history: Vec<HistoryEntry> = read_iter.collect::<rusqlite::Result<_>>()?;
        history.extend(read_history);

        history.sort_by(|a, b| b.accessed_at.cmp(&a.accessed_at));

        Ok(history)
    }

    pub fn upsert_manga(&self, manga: &Manga) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        let tags_json = serde_json::to_string(&manga.tags).unwrap_or_else(|_| "[]".to_string());
        conn.execute(
            "INSERT INTO manga (id, title, description, author, cover_art_id, cover_filename, cover_url, status, original_language, created_at, updated_at, mal_id, mal_score, mal_status, tags_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, author=excluded.author,
             cover_art_id=excluded.cover_art_id, cover_filename=excluded.cover_filename, cover_url=excluded.cover_url,
             status=excluded.status, original_language=excluded.original_language, updated_at=excluded.updated_at,
             mal_id=COALESCE(excluded.mal_id, manga.mal_id),
             mal_score=COALESCE(excluded.mal_score, manga.mal_score),
             mal_status=COALESCE(excluded.mal_status, manga.mal_status),
             tags_json=CASE WHEN excluded.tags_json = '[]' THEN manga.tags_json ELSE excluded.tags_json END",
            params![
                manga.id,
                manga.title,
                manga.description,
                manga.author,
                manga.cover_art_id,
                manga.cover_filename,
                manga.cover_url,
                manga.status,
                manga.original_language,
                manga.created_at,
                manga.updated_at,
                manga.mal_id,
                manga.mal_score,
                manga.mal_status,
                tags_json
            ],
        )?;
        Ok(())
    }

    pub fn cached_manga_details(&self, manga_id: &str) -> Result<Option<Manga>> {
        Ok(self.get_manga(manga_id)?.filter(|manga| {
            manga.author.is_some()
                && (manga.cover_filename.is_some() || manga.cover_art_id.is_none())
        }))
    }

    pub fn get_manga(&self, manga_id: &str) -> Result<Option<Manga>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT m.id, m.title, m.description, m.author, m.cover_art_id, m.cover_filename, m.cover_url,
             m.status, m.original_language, m.created_at, m.updated_at,
             m.mal_id, m.mal_score, m.mal_status, EXISTS(SELECT 1 FROM followed_manga f WHERE f.manga_id = m.id),
             m.tags_json AS tags_json
             FROM manga m WHERE m.id = ?1",
            [manga_id],
            manga_from_row,
        )
        .optional()
        .context("failed to load manga")
    }

    pub fn follow_manga(&self, manga_id: &str, language: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO followed_manga (manga_id, preferred_language, last_checked_at, notify_enabled, reading_status, status_updated_at)
             VALUES (?1, ?2, ?3, CASE WHEN ?1 LIKE 'local-%' THEN 0 ELSE 1 END, 'reading', ?3)
             ON CONFLICT(manga_id) DO UPDATE SET
               preferred_language = excluded.preferred_language,
               status_updated_at = COALESCE(followed_manga.status_updated_at, excluded.status_updated_at)",
            params![manga_id, language, now],
        )?;
        Ok(())
    }

    pub fn unfollow_manga(&self, manga_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM followed_manga WHERE manga_id = ?1", [manga_id])?;
        Ok(())
    }

    pub fn set_manga_notify_enabled(&self, manga_id: &str, enabled: bool) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE followed_manga SET notify_enabled = ?1 WHERE manga_id = ?2",
            params![if enabled { 1 } else { 0 }, manga_id],
        )?;
        Ok(())
    }

    pub fn get_followed_manga(&self, manga_id: &str) -> Result<Option<FollowedManga>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT m.id, m.title, m.description, m.author, m.cover_art_id, m.cover_filename, m.cover_url,
             m.status, m.original_language, m.created_at, m.updated_at,
             m.mal_id, m.mal_score, m.mal_status, 1, f.preferred_language, f.last_checked_at, f.notify_enabled,
             (SELECT COUNT(*) FROM chapters c WHERE c.manga_id = m.id AND c.read = 0),
             (SELECT GROUP_CONCAT(chapter, ', ') FROM (SELECT chapter FROM chapters WHERE manga_id = m.id AND read = 0 ORDER BY CAST(chapter AS REAL) DESC LIMIT 3)),
             (SELECT GROUP_CONCAT(category_id, ',') FROM manga_categories mc WHERE mc.manga_id = m.id),
             m.tags_json AS tags_json
             FROM followed_manga f JOIN manga m ON m.id = f.manga_id WHERE m.id = ?1",
            [manga_id],
            |row| {
                Ok(FollowedManga {
                    manga: manga_from_row(row)?,
                    preferred_language: row.get(15)?,
                    last_checked_at: row.get(16)?,
                    notify_enabled: row.get::<_, i64>(17)? == 1,
                    unread_count: row.get(18)?,
                    unread_chapters: row.get(19)?,
                    category_ids: row
                        .get::<_, Option<String>>(20)?
                        .map(|s| s.split(',').map(String::from).collect())
                        .unwrap_or_default(),
                })
            },
        )
        .optional()
        .context("failed to load followed manga")
    }

    pub fn followed(&self) -> Result<Vec<FollowedManga>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT m.id, m.title, m.description, m.author, m.cover_art_id, m.cover_filename, m.cover_url,
             m.status, m.original_language, m.created_at, m.updated_at,
             m.mal_id, m.mal_score, m.mal_status, 1, f.preferred_language, f.last_checked_at, f.notify_enabled,
             (SELECT COUNT(*) FROM chapters c WHERE c.manga_id = m.id AND c.read = 0),
             (SELECT GROUP_CONCAT(chapter, ', ') FROM (SELECT chapter FROM chapters WHERE manga_id = m.id AND read = 0 ORDER BY CAST(chapter AS REAL) DESC LIMIT 3)),
             (SELECT GROUP_CONCAT(category_id, ',') FROM manga_categories mc WHERE mc.manga_id = m.id),
             m.tags_json AS tags_json
             FROM followed_manga f JOIN manga m ON m.id = f.manga_id ORDER BY m.title ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(FollowedManga {
                manga: manga_from_row(row)?,
                preferred_language: row.get(15)?,
                last_checked_at: row.get(16)?,
                notify_enabled: row.get::<_, i64>(17)? == 1,
                unread_count: row.get(18)?,
                unread_chapters: row.get(19)?,
                category_ids: row
                    .get::<_, Option<String>>(20)?
                    .map(|s| s.split(',').map(String::from).collect())
                    .unwrap_or_default(),
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to load followed manga")
    }

    fn write_chapter(conn: &Connection, chapter: &Chapter) -> Result<bool> {
        let existed: Option<String> = conn
            .query_row(
                "SELECT id FROM chapters WHERE id = ?1",
                [&chapter.id],
                |row| row.get(0),
            )
            .optional()?;
        conn.execute(
            "INSERT INTO chapters (id, manga_id, volume, chapter, title, translated_language, scanlator_group, external_url,
             publish_at, readable_at, pages, read)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET volume=excluded.volume, chapter=excluded.chapter, title=excluded.title,
             scanlator_group=excluded.scanlator_group, external_url=excluded.external_url, publish_at=excluded.publish_at,
             readable_at=excluded.readable_at, pages=excluded.pages",
            params![
                chapter.id,
                chapter.manga_id,
                chapter.volume,
                chapter.chapter,
                chapter.title,
                chapter.translated_language,
                chapter.scanlator_group,
                chapter.external_url,
                chapter.publish_at,
                chapter.readable_at,
                chapter.pages,
                if chapter.read { 1 } else { 0 }
            ],
        )?;
        Ok(existed.is_none())
    }

    fn ratings_key(ratings: &[String]) -> String {
        let mut ratings = ratings.to_vec();
        ratings.sort();
        ratings.dedup();
        ratings.join(",")
    }

    pub fn catalog_complete(&self, manga: &str, lang: &str, ratings: &[String]) -> Result<bool> {
        Ok(self.conn.lock().unwrap().query_row(
            "SELECT EXISTS(SELECT 1 FROM chapter_catalog WHERE manga_id=?1 AND language=?2 AND ratings=?3)",
            params![manga, lang, Self::ratings_key(ratings)], |row| row.get(0),
        )?)
    }

    pub fn save_catalog(
        &self,
        manga: &str,
        lang: &str,
        ratings: &[String],
        chapters: &[Chapter],
    ) -> Result<Vec<usize>> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let mut added = Vec::new();
        for (index, chapter) in chapters.iter().enumerate() {
            if Self::write_chapter(&tx, chapter)? {
                added.push(index);
            }
        }
        tx.execute(
            "INSERT OR IGNORE INTO chapter_catalog VALUES (?1, ?2, ?3)",
            params![manga, lang, Self::ratings_key(ratings)],
        )?;
        tx.commit()?;
        Ok(added)
    }

    pub fn chapter_language(&self, manga_id: &str, chapter_id: &str) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        Ok(conn
            .query_row(
                "SELECT translated_language FROM chapters WHERE manga_id = ?1 AND id = ?2",
                params![manga_id, chapter_id],
                |row| row.get(0),
            )
            .optional()?)
    }

    pub fn chapters(&self, manga_id: &str, language: &str) -> Result<Vec<Chapter>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, manga_id, volume, chapter, title, translated_language, scanlator_group, external_url,
             publish_at, readable_at, pages, read, 0, bookmarked,
             CASE WHEN page_offset_explicit = 1 THEN page_offset ELSE COALESCE(
                 (SELECT page_offset_default FROM manga_preferences WHERE manga_id = chapters.manga_id), 0
             ) END FROM chapters
             WHERE manga_id = ?1 AND translated_language = ?2
             ORDER BY CAST(volume AS INTEGER), CAST(chapter AS REAL), readable_at ASC",
        )?;
        let rows = stmt.query_map(params![manga_id, language], chapter_from_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to load chapters")
    }

    pub fn mark_chapter_read(&self, chapter_id: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute("UPDATE chapters SET read = 1 WHERE id = ?1", [chapter_id])?;
        conn.execute(
            "INSERT INTO reading_progress (chapter_id, page_index, completed, updated_at)
             VALUES (?1, COALESCE((SELECT page_index FROM reading_progress WHERE chapter_id = ?1), 0), 1, ?2)
             ON CONFLICT(chapter_id) DO UPDATE SET completed=1, updated_at=excluded.updated_at",
            params![chapter_id, now],
        )?;
        conn.execute(
            "INSERT INTO reading_history (chapter_id, completed_at) VALUES (?1, ?2)
             ON CONFLICT(chapter_id) DO UPDATE SET completed_at=excluded.completed_at",
            params![chapter_id, now],
        )?;
        Ok(())
    }

    pub fn mark_chapter_unread(&self, chapter_id: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute("UPDATE chapters SET read = 0 WHERE id = ?1", [chapter_id])?;
        conn.execute(
            "UPDATE reading_progress SET completed = 0, updated_at = ?2 WHERE chapter_id = ?1",
            params![chapter_id, now],
        )?;
        Ok(())
    }

    pub fn mark_previous_chapters_read(
        &self,
        manga_id: &str,
        language: &str,
        chapter_id: &str,
    ) -> Result<Vec<String>> {
        let now = Utc::now().to_rfc3339();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let ordered: Vec<(String, bool)> = {
            let mut stmt = tx.prepare(
                "SELECT id, read FROM chapters
                 WHERE manga_id = ?1 AND translated_language = ?2
                 ORDER BY CAST(volume AS INTEGER), CAST(chapter AS REAL), readable_at ASC",
            )?;
            let rows = stmt.query_map(params![manga_id, language], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)? == 1))
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        let mut affected = Vec::new();
        for (id, already_read) in ordered {
            if id == chapter_id {
                break;
            }
            if !already_read {
                tx.execute("UPDATE chapters SET read = 1 WHERE id = ?1", [&id])?;
                tx.execute(
                    "INSERT INTO reading_progress (chapter_id, page_index, completed, updated_at)
                     VALUES (?1, COALESCE((SELECT page_index FROM reading_progress WHERE chapter_id = ?1), 0), 1, ?2)
                     ON CONFLICT(chapter_id) DO UPDATE SET completed=1, updated_at=excluded.updated_at",
                    params![id, now],
                )?;
                tx.execute(
                    "INSERT INTO reading_history (chapter_id, completed_at) VALUES (?1, ?2)
                     ON CONFLICT(chapter_id) DO UPDATE SET completed_at=excluded.completed_at",
                    params![id, now],
                )?;
                affected.push(id);
            }
        }

        tx.commit()?;
        Ok(affected)
    }

    pub fn get_scanlator_groups(&self, manga_id: &str, language: &str) -> Result<Vec<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT COALESCE(NULLIF(TRIM(scanlator_group), ''), '') FROM chapters
             WHERE manga_id = ?1 AND translated_language = ?2
             ORDER BY 1 ASC",
        )?;
        let rows = stmt.query_map(params![manga_id, language], |row| row.get::<_, String>(0))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to load scanlator groups")
    }

    pub fn toggle_chapter_bookmark(&self, chapter_id: &str) -> Result<bool> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE chapters SET bookmarked = CASE WHEN bookmarked = 1 THEN 0 ELSE 1 END WHERE id = ?1",
            [chapter_id],
        )?;
        let bookmarked: i64 = conn.query_row(
            "SELECT bookmarked FROM chapters WHERE id = ?1",
            [chapter_id],
            |row| row.get(0),
        )?;
        Ok(bookmarked == 1)
    }

    pub fn set_chapter_page_offset(&self, chapter_id: &str, page_offset: i64) -> Result<()> {
        let normalized = if page_offset == 1 { 1 } else { 0 };
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE chapters SET page_offset = ?2, page_offset_explicit = 1 WHERE id = ?1",
            params![chapter_id, normalized],
        )?;
        Ok(())
    }

    pub fn get_manga_preferences(&self, manga_id: &str) -> Result<Option<MangaPreferences>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT manga_id, reading_mode, page_offset_default, crop_borders, filters_json, bg_color, direction
             FROM manga_preferences WHERE manga_id = ?1",
            [manga_id],
            |row| {
                Ok(MangaPreferences {
                    manga_id: row.get(0)?,
                    reading_mode: row.get(1)?,
                    page_offset_default: row.get(2)?,
                    crop_borders: row.get::<_, Option<i64>>(3)?.map(|v| v == 1),
                    filters_json: row.get(4)?,
                    bg_color: row.get(5)?,
                    direction: row.get(6)?,
                })
            },
        )
        .optional()
        .context("failed to load manga preferences")
    }

    pub fn save_manga_preferences(&self, prefs: &MangaPreferences) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO manga_preferences (manga_id, reading_mode, page_offset_default, crop_borders, filters_json, bg_color, direction)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(manga_id) DO UPDATE SET
               reading_mode = excluded.reading_mode,
               page_offset_default = excluded.page_offset_default,
               crop_borders = excluded.crop_borders,
               filters_json = excluded.filters_json,
               bg_color = excluded.bg_color,
               direction = excluded.direction",
            params![
                prefs.manga_id,
                prefs.reading_mode,
                prefs.page_offset_default,
                prefs.crop_borders.map(|b| if b { 1i64 } else { 0i64 }),
                prefs.filters_json,
                prefs.bg_color,
                prefs.direction,
            ],
        )?;
        Ok(())
    }

    pub fn delete_manga_preferences(&self, manga_id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM manga_preferences WHERE manga_id = ?1",
            [manga_id],
        )?;
        Ok(())
    }

    pub fn resolve_reader_preferences(&self, manga_id: &str) -> Result<ResolvedReaderPreferences> {
        let global = self.get_settings()?;
        let manga = self.get_manga_preferences(manga_id)?;
        let has_manga_override = manga.is_some();

        let reading_mode = manga
            .as_ref()
            .and_then(|m| m.reading_mode.clone())
            .unwrap_or_else(|| global.reader_mode.clone());
        let page_offset_default = manga
            .as_ref()
            .and_then(|m| m.page_offset_default)
            .unwrap_or(0);
        let crop_borders = manga
            .as_ref()
            .and_then(|m| m.crop_borders)
            .unwrap_or(global.reader_crop_borders);
        let filters_json = manga
            .as_ref()
            .and_then(|m| m.filters_json.clone())
            .unwrap_or_else(|| global.reader_filters_json.clone());
        let bg_color = manga
            .as_ref()
            .and_then(|m| m.bg_color.clone())
            .unwrap_or_else(|| global.reader_bg_color.clone());
        let direction = manga
            .as_ref()
            .and_then(|m| m.direction.clone())
            .unwrap_or_else(|| global.reader_direction.clone());

        Ok(ResolvedReaderPreferences {
            reading_mode,
            page_offset_default,
            crop_borders,
            filters_json,
            bg_color,
            direction,
            has_manga_override,
        })
    }

    pub fn save_progress(&self, chapter_id: &str, page_index: i64, completed: bool) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO reading_progress (chapter_id, page_index, completed, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(chapter_id) DO UPDATE SET page_index=excluded.page_index,
             completed=CASE WHEN (SELECT read FROM chapters WHERE id=reading_progress.chapter_id)=1 THEN 1 ELSE excluded.completed END,
             updated_at=excluded.updated_at",
            params![chapter_id, page_index, if completed { 1 } else { 0 }, now],
        )?;
        Ok(())
    }

    pub fn progress(&self, chapter_id: &str) -> Result<ReadingProgress> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT chapter_id, page_index, completed, updated_at FROM reading_progress WHERE chapter_id = ?1",
            [chapter_id],
            |row| {
                Ok(ReadingProgress {
                    chapter_id: row.get(0)?,
                    page_index: row.get(1)?,
                    completed: row.get::<_, i64>(2)? == 1,
                    updated_at: row.get(3)?,
                })
            },
        )
        .optional()
        .map(|value| {
            value.unwrap_or_else(|| ReadingProgress {
                chapter_id: chapter_id.to_string(),
                page_index: 0,
                completed: false,
                updated_at: Utc::now().to_rfc3339(),
            })
        })
        .context("failed to load reading progress")
    }

    pub fn cached_cover_path(&self, manga_id: &str, filename: &str) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT local_path FROM cover_cache WHERE manga_id = ?1 AND filename = ?2",
            params![manga_id, filename],
            |row| row.get(0),
        )
        .optional()
        .context("failed to load cached cover")
    }

    pub fn save_cover_cache(&self, manga_id: &str, filename: &str, local_path: &str) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO cover_cache (manga_id, filename, local_path, cached_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(manga_id, filename) DO UPDATE SET local_path=excluded.local_path, cached_at=excluded.cached_at",
            params![manga_id, filename, local_path, now],
        )?;
        Ok(())
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        Ok(AppSettings {
            default_language: self
                .get_setting("default_language")?
                .unwrap_or_else(|| "pt-br".to_string()),
            update_interval_minutes: self
                .get_setting("update_interval_minutes")?
                .and_then(|value| value.parse().ok())
                .unwrap_or(60),
            content_ratings: self
                .get_setting("content_ratings")?
                .and_then(|value| serde_json::from_str(&value).ok())
                .unwrap_or_else(|| vec!["safe".to_string(), "suggestive".to_string()]),
            user_agent: self
                .get_setting("user_agent")?
                .unwrap_or_else(|| "Mangaba/0.1.0 (+local desktop app)".to_string()),
            theme: self
                .get_setting("theme")?
                .unwrap_or_else(|| "system".to_string()),
            reader_mode: self
                .get_setting("reader_mode")?
                .unwrap_or_else(|| "scroll".to_string()),
            reader_layout: self
                .get_setting("reader_layout")?
                .unwrap_or_else(|| "single".to_string()),
            reader_fit: self
                .get_setting("reader_fit")?
                .unwrap_or_else(|| "auto".to_string()),
            api_token: self.get_setting("api_token")?,
            mal_client_id: self
                .get_setting("mal_client_id")?
                .or_else(|| std::env::var("MAL_CLIENT_ID").ok()),
            hide_empty_uncategorized: self
                .get_setting("hide_empty_uncategorized")?
                .map(|v| v == "true")
                .unwrap_or(false),
            mal_sync_on_read: self
                .get_setting("mal_sync_on_read")?
                .map(|v| v == "true")
                .unwrap_or(true),
            mal_sync_on_complete: self
                .get_setting("mal_sync_on_complete")?
                .map(|v| v == "true")
                .unwrap_or(true),
            mal_ask_before_sync: self
                .get_setting("mal_ask_before_sync")?
                .map(|v| v == "true")
                .unwrap_or(false),
            mal_sync_score: self
                .get_setting("mal_sync_score")?
                .map(|v| v == "true")
                .unwrap_or(false),
            chapters_hide_read: self
                .get_setting("chapters_hide_read")?
                .map(|v| v == "true")
                .unwrap_or(false),
            reader_crop_borders: self
                .get_setting("reader_crop_borders")?
                .map(|v| v == "true")
                .unwrap_or(false),
            reader_filters_json: self
                .get_setting("reader_filters_json")?
                .unwrap_or_else(|| r#"{"brightness":1,"grayscale":0,"invert":0}"#.to_string()),
            reader_bg_color: self
                .get_setting("reader_bg_color")?
                .unwrap_or_else(|| "#000000".to_string()),
            reader_direction: self
                .get_setting("reader_direction")?
                .unwrap_or_else(|| "ltr".to_string()),
            avg_minutes_per_chapter: self
                .get_setting("avg_minutes_per_chapter")?
                .and_then(|value| value.parse::<i32>().ok())
                .map(|value| value.clamp(1, 120))
                .unwrap_or(5),
        })
    }

    pub fn update_settings(&self, settings: serde_json::Value) -> Result<()> {
        if let Some(map) = settings.as_object() {
            for (key, value) in map {
                if value.is_null() {
                    self.remove_setting(key)?;
                    continue;
                }

                if key == "avg_minutes_per_chapter" {
                    let parsed = if let Some(n) = value.as_i64() {
                        n
                    } else if let Some(s) = value.as_str() {
                        s.trim()
                            .parse::<i64>()
                            .map_err(|_| anyhow!("avg_minutes_per_chapter invalido"))?
                    } else {
                        bail!("avg_minutes_per_chapter invalido");
                    };
                    if !(1..=120).contains(&parsed) {
                        bail!("avg_minutes_per_chapter deve estar entre 1 e 120");
                    }
                    self.set_setting(key, &parsed.to_string())?;
                    continue;
                }

                let value = if value.is_string() {
                    value.as_str().unwrap_or_default().to_string()
                } else {
                    value.to_string()
                };
                self.set_setting(key, &value)?;
            }
        }
        Ok(())
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()
        .context("failed to load setting")
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn remove_setting(&self, key: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM app_settings WHERE key = ?1", [key])?;
        Ok(())
    }

    pub fn get_categories(&self) -> Result<Vec<Category>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, color, icon, sort_order FROM categories ORDER BY sort_order ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(Category {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                icon: row.get(3)?,
                sort_order: row.get(4)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to load categories")
    }

    pub fn upsert_category(&self, category: &Category) -> Result<()> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        if conn.query_row("SELECT EXISTS(SELECT 1 FROM reading_categories WHERE lower(status)=lower(trim(?1)) AND id<>?2)",
            params![category.name, category.id], |row| row.get::<_, bool>(0))? {
            bail!("Essa categoria de leitura já existe.");
        }
        conn.execute(
            "INSERT INTO categories (id, name, color, icon, sort_order, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, icon=excluded.icon,
             sort_order=excluded.sort_order, updated_at=excluded.updated_at",
            params![
                category.id,
                category.name,
                category.color,
                category.icon,
                category.sort_order,
                now,
                now,
            ],
        )?;
        Ok(())
    }

    pub fn delete_category(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM categories WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn set_manga_categories(&self, manga_id: &str, category_ids: &[String]) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM manga_categories WHERE manga_id = ?1",
            [manga_id],
        )?;
        for category_id in category_ids {
            tx.execute(
                "INSERT INTO manga_categories (manga_id, category_id) VALUES (?1, ?2)",
                params![manga_id, category_id],
            )?;
        }
        let states: i64 = tx.query_row("SELECT COUNT(*) FROM manga_categories mc JOIN reading_categories rc ON rc.id=mc.category_id WHERE mc.manga_id=?1", [manga_id], |row| row.get(0))?;
        if states > 1 {
            bail!("Escolha apenas um estado de leitura.");
        }
        tx.commit()?;
        Ok(())
    }

    pub fn get_user_profile_raw(&self, id: &str) -> Result<Option<(String, i32, String)>> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT data, schema_version, updated_at FROM user_profile WHERE id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .context("failed to load user profile")
    }

    pub fn upsert_user_profile_raw(
        &self,
        id: &str,
        data_json: &str,
        schema_version: i32,
        updated_at: &str,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO user_profile (id, data, schema_version, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET
               data = excluded.data,
               schema_version = excluded.schema_version,
               updated_at = excluded.updated_at",
            params![id, data_json, schema_version, updated_at],
        )?;
        Ok(())
    }

    pub fn set_manga_reading_status(
        &self,
        manga_id: &str,
        status: &str,
        status_updated_at: Option<&str>,
    ) -> Result<()> {
        let canonical = normalize_reading_status(status)
            .ok_or_else(|| anyhow!("Status de leitura inválido: {status}"))?;
        let now = status_updated_at
            .map(ToString::to_string)
            .unwrap_or_else(|| Utc::now().to_rfc3339());
        let conn = self.conn.lock().unwrap();
        let updated = conn.execute(
            "UPDATE manga SET reading_status = ?2, status_updated_at = ?3 WHERE id = ?1",
            params![manga_id, canonical, now],
        )?;
        if updated == 0 {
            bail!("Mangá não encontrado na biblioteca local: {manga_id}");
        }
        conn.execute(
            "UPDATE followed_manga SET reading_status = ?2, status_updated_at = ?3 WHERE manga_id = ?1",
            params![manga_id, canonical, now],
        )?;
        Ok(())
    }

    pub fn set_manga_user_score(&self, manga_id: &str, score: Option<f64>) -> Result<()> {
        if let Some(val) = score {
            if !val.is_finite() || !(1.0..=10.0).contains(&val) {
                bail!("Nota deve estar entre 1.0 e 10.0");
            }
        }
        let conn = self.conn.lock().unwrap();
        let updated = conn.execute(
            "UPDATE manga SET user_score = ?2 WHERE id = ?1",
            params![manga_id, score],
        )?;
        if updated == 0 {
            bail!("Mangá não encontrado na biblioteca local: {manga_id}");
        }
        Ok(())
    }

    pub fn ensure_followed_manga_from_sync(
        &self,
        manga: &Manga,
        preferred_language: &str,
    ) -> Result<()> {
        self.upsert_manga(manga)?;
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO followed_manga (manga_id, preferred_language, last_checked_at, notify_enabled, reading_status, status_updated_at)
             VALUES (?1, ?2, ?3, CASE WHEN ?1 LIKE 'local-%' THEN 0 ELSE 1 END, 'reading', ?3)
             ON CONFLICT(manga_id) DO UPDATE SET
               last_checked_at = excluded.last_checked_at",
            params![manga.id, preferred_language, now],
        )?;
        Ok(())
    }

    pub fn list_user_favorites(&self) -> Result<Vec<UserFavorite>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, category, target_id, name, subtitle, image_url, source, sort_order, created_at
             FROM user_favorites
             ORDER BY category ASC, sort_order ASC, created_at ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(UserFavorite {
                id: row.get(0)?,
                category: row.get(1)?,
                target_id: row.get(2)?,
                name: row.get(3)?,
                subtitle: row.get(4)?,
                image_url: row.get(5)?,
                source: row.get(6)?,
                sort_order: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .context("failed to load user favorites")
    }

    pub fn add_user_favorite(&self, fav: &UserFavorite) -> Result<UserFavorite> {
        if !matches!(
            fav.category.as_str(),
            "manga" | "characters" | "authors" | "groups"
        ) {
            bail!("Categoria de favorito inválida: {}", fav.category);
        }
        if fav.target_id.trim().is_empty() || fav.name.trim().is_empty() {
            bail!("Favorito requer targetId e name não vazios");
        }
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO user_favorites (id, category, target_id, name, subtitle, image_url, source, sort_order, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(category, target_id) DO UPDATE SET
               name = excluded.name,
               subtitle = excluded.subtitle,
               image_url = excluded.image_url,
               source = CASE WHEN user_favorites.source = 'local' THEN 'local' ELSE excluded.source END,
               sort_order = excluded.sort_order",
            params![
                fav.id,
                fav.category,
                fav.target_id,
                fav.name,
                fav.subtitle,
                fav.image_url,
                fav.source,
                fav.sort_order,
                fav.created_at,
            ],
        )?;
        conn.query_row(
            "SELECT id, category, target_id, name, subtitle, image_url, source, sort_order, created_at
             FROM user_favorites WHERE category = ?1 AND target_id = ?2",
            params![fav.category, fav.target_id],
            |row| {
                Ok(UserFavorite {
                    id: row.get(0)?,
                    category: row.get(1)?,
                    target_id: row.get(2)?,
                    name: row.get(3)?,
                    subtitle: row.get(4)?,
                    image_url: row.get(5)?,
                    source: row.get(6)?,
                    sort_order: row.get(7)?,
                    created_at: row.get(8)?,
                })
            },
        )
        .context("failed to load saved favorite")
    }

    pub fn remove_user_favorite(&self, id: &str) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM user_favorites WHERE id = ?1", [id])?;
        Ok(())
    }

    pub fn reconcile_mangadex_group_favorites(
        &self,
        groups: &[(String, String, Option<String>)],
    ) -> Result<i32> {
        let now = Utc::now().to_rfc3339();
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let fetched_ids: HashSet<&str> = groups.iter().map(|(id, _, _)| id.as_str()).collect();
        let existing_md_ids: Vec<(String, String)> = {
            let mut stmt = tx.prepare(
                "SELECT id, target_id FROM user_favorites WHERE category = 'groups' AND source = 'mangadex'",
            )?;
            let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        for (row_id, target_id) in existing_md_ids {
            if !fetched_ids.contains(target_id.as_str()) {
                tx.execute("DELETE FROM user_favorites WHERE id = ?1", [row_id])?;
            }
        }

        let mut synced_count = 0i32;
        for (idx, (group_id, name, subtitle)) in groups.iter().enumerate() {
            let fav_id = format!("md-group-{group_id}");
            tx.execute(
                "INSERT INTO user_favorites (id, category, target_id, name, subtitle, image_url, source, sort_order, created_at)
                 VALUES (?1, 'groups', ?2, ?3, ?4, NULL, 'mangadex', ?5, ?6)
                 ON CONFLICT(category, target_id) DO UPDATE SET
                   name = CASE WHEN user_favorites.source = 'local' THEN user_favorites.name ELSE excluded.name END,
                   subtitle = CASE WHEN user_favorites.source = 'local' THEN user_favorites.subtitle ELSE excluded.subtitle END",
                params![fav_id, group_id, name, subtitle, idx as i32, now],
            )?;
            synced_count += 1;
        }

        tx.commit()?;
        Ok(synced_count)
    }

    pub fn get_profile_showcase_data(
        &self,
        sync_state: &str,
        username: Option<String>,
    ) -> Result<ProfileShowcaseData> {
        let avg_minutes_per_chapter = self.get_settings()?.avg_minutes_per_chapter.clamp(1, 120);
        let favorites_list = self.list_user_favorites()?;

        let mut favorites = ProfileFavoritesByCategory::default();
        for fav in favorites_list {
            match fav.category.as_str() {
                "manga" => favorites.manga.push(fav),
                "characters" => favorites.characters.push(fav),
                "authors" => favorites.authors.push(fav),
                "groups" => favorites.groups.push(fav),
                _ => {}
            }
        }

        let conn = self.conn.lock().unwrap();

        let mut manga_by_status: HashMap<String, Vec<ProfileMangaCard>> = HashMap::new();
        for key in CANONICAL_STATUSES {
            manga_by_status.insert((*key).to_string(), Vec::new());
        }
        manga_by_status.insert("recentCompleted".to_string(), Vec::new());

        let mut status_counts = ProfileStatusCounts::default();
        let mut status_updates_raw: Vec<ProfileRecentUpdate> = Vec::new();

        {
            let mut stmt = conn.prepare(
                "SELECT
                   m.id,
                   m.title,
                   m.cover_url,
                   m.cover_filename,
                   COALESCE(NULLIF(m.reading_status, ''), NULLIF(f.reading_status, ''), 'reading') AS eff_status,
                   m.user_score,
                   COALESCE(m.status_updated_at, f.status_updated_at, m.updated_at) AS eff_updated,
                   (f.manga_id IS NOT NULL) AS is_followed,
                   COALESCE(m.status_updated_at, f.status_updated_at) AS explicit_status_updated
                 FROM manga m
                 LEFT JOIN followed_manga f ON f.manga_id = m.id
                 WHERE EXISTS(SELECT 1 FROM followed_manga f2 WHERE f2.manga_id = m.id)
                    OR m.reading_status IS NOT NULL
                 ORDER BY eff_updated DESC, m.title ASC",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw_status: String = row.get(4)?;
                let canonical = normalize_reading_status(&raw_status)
                    .unwrap_or("reading")
                    .to_string();
                let card = ProfileMangaCard {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    cover_url: row.get(2)?,
                    cover_filename: row.get(3)?,
                    reading_status: canonical,
                    user_score: row.get(5)?,
                    status_updated_at: row.get(6)?,
                    followed: row.get::<_, i64>(7)? == 1,
                };
                let explicit_ts: Option<String> = row.get(8)?;
                Ok((card, explicit_ts))
            })?;

            for item in rows {
                let (card, explicit_ts) = item?;
                match card.reading_status.as_str() {
                    "reading" => status_counts.reading += 1,
                    "completed" => status_counts.completed += 1,
                    "on_hold" => status_counts.on_hold += 1,
                    "dropped" => status_counts.dropped += 1,
                    "plan_to_read" => status_counts.plan_to_read += 1,
                    "re_reading" => status_counts.re_reading += 1,
                    _ => {}
                }
                if let Some(updated_at) = explicit_ts {
                    status_updates_raw.push(ProfileRecentUpdate {
                        manga_id: card.id.clone(),
                        manga_title: card.title.clone(),
                        cover_url: card.cover_url.clone(),
                        cover_filename: card.cover_filename.clone(),
                        updated_at,
                        reading_status: card.reading_status.clone(),
                        chapter_number: None,
                        chapter_title: None,
                        user_score: card.user_score,
                        update_kind: "status".to_string(),
                    });
                }
                if card.reading_status == "completed" {
                    if let Some(list) = manga_by_status.get_mut("recentCompleted") {
                        list.push(card.clone());
                    }
                }
                if let Some(list) = manga_by_status.get_mut(&card.reading_status) {
                    list.push(card);
                }
            }
        }

        let total_entries = status_counts.reading
            + status_counts.completed
            + status_counts.on_hold
            + status_counts.dropped
            + status_counts.plan_to_read
            + status_counts.re_reading;
        let reread = status_counts.re_reading;

        let chapters: i32 = conn
            .query_row("SELECT COUNT(*) FROM chapters WHERE read = 1", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap_or(0) as i32;

        let volumes: i32 = conn
            .query_row(
                "SELECT COUNT(DISTINCT manga_id || ':' || TRIM(volume))
                 FROM chapters
                 WHERE read = 1 AND volume IS NOT NULL AND TRIM(volume) != ''",
                [],
                |row| row.get::<_, i64>(0),
            )
            .unwrap_or(0) as i32;

        let days = (chapters as f64 * avg_minutes_per_chapter as f64) / 1440.0;

        let mean_score: Option<f64> = conn
            .query_row(
                "SELECT AVG(m.user_score)
                 FROM manga m
                 WHERE m.user_score IS NOT NULL
                   AND (m.reading_status IS NOT NULL
                        OR EXISTS (SELECT 1 FROM followed_manga f WHERE f.manga_id = m.id))",
                [],
                |row| row.get(0),
            )
            .optional()?
            .flatten();

        let mut recent_updates: Vec<ProfileRecentUpdate> = {
            let mut stmt = conn.prepare(
                "SELECT
                   m.id,
                   m.title,
                   m.cover_url,
                   m.cover_filename,
                   rh.completed_at,
                   COALESCE(NULLIF(m.reading_status, ''), NULLIF(f.reading_status, ''), 'reading') AS eff_status,
                   c.chapter,
                   c.title,
                   m.user_score
                 FROM reading_history rh
                 JOIN chapters c ON c.id = rh.chapter_id
                 JOIN manga m ON m.id = c.manga_id
                 LEFT JOIN followed_manga f ON f.manga_id = m.id
                 ORDER BY rh.completed_at DESC
                 LIMIT 10",
            )?;
            let rows = stmt.query_map([], |row| {
                let raw_status: String = row.get(5)?;
                let reading_status = normalize_reading_status(&raw_status)
                    .unwrap_or("reading")
                    .to_string();
                Ok(ProfileRecentUpdate {
                    manga_id: row.get(0)?,
                    manga_title: row.get(1)?,
                    cover_url: row.get(2)?,
                    cover_filename: row.get(3)?,
                    updated_at: row.get(4)?,
                    reading_status,
                    chapter_number: row.get(6)?,
                    chapter_title: row.get(7)?,
                    user_score: row.get(8)?,
                    update_kind: "chapter".to_string(),
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        recent_updates.extend(status_updates_raw);
        recent_updates.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        recent_updates.truncate(3);

        // Compute reading streak from distinct calendar dates in reading_history
        let reading_dates: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT DATE(completed_at)
                 FROM reading_history
                 WHERE completed_at IS NOT NULL AND DATE(completed_at) IS NOT NULL
                 ORDER BY 1 ASC",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let best_streak = compute_best_streak_days(&reading_dates);

        let chapter_timestamps: Vec<String> = {
            let mut stmt = conn.prepare(
                "SELECT completed_at FROM reading_history WHERE completed_at IS NOT NULL ORDER BY completed_at ASC",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };

        let mut achievements = Vec::new();
        for &target in ACHIEVEMENT_CHAPTER_TIERS {
            let unlocked = chapters >= target;
            let unlocked_at = if unlocked && target > 0 {
                chapter_timestamps
                    .get((target as usize).saturating_sub(1))
                    .cloned()
            } else {
                None
            };
            achievements.push(ProfileAchievement {
                id: format!("chapters-{target}"),
                category: "chapters".to_string(),
                title: chapter_milestone_title(target).to_string(),
                description: format!(
                    "Leia {target} {}",
                    if target == 1 {
                        "capítulo"
                    } else {
                        "capítulos"
                    }
                ),
                unlocked,
                progress: chapters.min(target),
                target,
                unlocked_at,
            });
        }
        for &target in ACHIEVEMENT_REREAD_TIERS {
            achievements.push(ProfileAchievement {
                id: format!("rereads-{target}"),
                category: "rereads".to_string(),
                title: if target == 1 {
                    "Releitor".to_string()
                } else {
                    "Nostálgico".to_string()
                },
                description: format!(
                    "Tenha {target} {} em releitura",
                    if target == 1 { "mangá" } else { "mangás" }
                ),
                unlocked: reread >= target,
                progress: reread.min(target),
                target,
                unlocked_at: None,
            });
        }
        for &target in ACHIEVEMENT_STREAK_TIERS {
            achievements.push(ProfileAchievement {
                id: format!("streak-{target}"),
                category: "streak".to_string(),
                title: format!("Sequência {target}d"),
                description: format!("Leia por {target} dias consecutivos"),
                unlocked: best_streak >= target,
                progress: best_streak.min(target),
                target,
                unlocked_at: None,
            });
        }

        let joined_at: Option<String> = conn
            .query_row(
                "SELECT MIN(ts) FROM (
                   SELECT MIN(status_updated_at) AS ts FROM followed_manga WHERE status_updated_at IS NOT NULL
                   UNION ALL
                   SELECT MIN(status_updated_at) AS ts FROM manga WHERE status_updated_at IS NOT NULL
                   UNION ALL
                   SELECT MIN(accessed_at) AS ts FROM manga_history WHERE accessed_at IS NOT NULL
                   UNION ALL
                   SELECT MIN(completed_at) AS ts FROM reading_history WHERE completed_at IS NOT NULL
                   UNION ALL
                   SELECT MIN(updated_at) AS ts FROM user_profile WHERE updated_at IS NOT NULL
                 ) WHERE ts IS NOT NULL",
                [],
                |row| row.get(0),
            )
            .optional()?
            .flatten();

        Ok(ProfileShowcaseData {
            status_counts,
            total_entries,
            chapters,
            volumes,
            days,
            avg_minutes_per_chapter,
            is_estimated: true,
            mean_score,
            reread,
            recent_updates,
            manga_by_status,
            achievements,
            favorites,
            sync_state: sync_state.to_string(),
            username,
            joined_at,
        })
    }

    fn seed_settings(&self) -> Result<()> {
        let defaults = [
            ("default_language", "pt-br"),
            ("update_interval_minutes", "60"),
            ("content_ratings", r#"["safe","suggestive"]"#),
            ("user_agent", "Mangaba/0.1.0 (+local desktop app)"),
            ("theme", "system"),
            ("reader_mode", "scroll"),
            ("mal_sync_on_read", "true"),
            ("mal_sync_on_complete", "true"),
            ("mal_ask_before_sync", "false"),
            ("mal_sync_score", "false"),
            ("avg_minutes_per_chapter", "5"),
        ];
        for (key, value) in defaults {
            if self.get_setting(key)?.is_none() {
                self.set_setting(key, value)?;
            }
        }
        Ok(())
    }
}

fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(
            r#"
        CREATE TABLE manga (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          cover_filename TEXT,
          status TEXT,
          original_language TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE followed_manga (
          manga_id TEXT PRIMARY KEY,
          preferred_language TEXT NOT NULL DEFAULT 'pt-br',
          last_checked_at TEXT,
          notify_enabled INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (manga_id) REFERENCES manga(id)
        );
        CREATE TABLE chapters (
          id TEXT PRIMARY KEY,
          manga_id TEXT NOT NULL,
          volume TEXT,
          chapter TEXT,
          title TEXT,
          translated_language TEXT NOT NULL,
          scanlator_group TEXT,
          external_url TEXT,
          publish_at TEXT,
          readable_at TEXT,
          pages INTEGER,
          read INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (manga_id) REFERENCES manga(id)
        );
        CREATE TABLE cover_cache (
          manga_id TEXT NOT NULL,
          filename TEXT NOT NULL,
          local_path TEXT NOT NULL,
          cached_at TEXT NOT NULL,
          PRIMARY KEY (manga_id, filename)
        );
        CREATE TABLE reading_progress (
          chapter_id TEXT PRIMARY KEY,
          page_index INTEGER NOT NULL DEFAULT 0 CHECK(page_index >= 0),
          completed INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (chapter_id) REFERENCES chapters(id)
        );
        CREATE TABLE app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE INDEX idx_chapters_manga_id ON chapters(manga_id);
        CREATE INDEX idx_chapters_language ON chapters(translated_language);
        CREATE INDEX idx_chapters_readable ON chapters(readable_at DESC);
        "#,
        ),
        M::up(
            r#"
            ALTER TABLE manga ADD COLUMN author TEXT;
            ALTER TABLE manga ADD COLUMN cover_art_id TEXT;
            ALTER TABLE manga ADD COLUMN cover_url TEXT;
            "#,
        ),
        M::up(
            r#"
            ALTER TABLE manga ADD COLUMN mal_id INTEGER;
            ALTER TABLE manga ADD COLUMN mal_score REAL;
            ALTER TABLE manga ADD COLUMN mal_status TEXT;
            "#,
        ),
        M::up(
            r#"
            CREATE TABLE categories (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              color TEXT NOT NULL,
              icon TEXT NOT NULL,
              sort_order INTEGER NOT NULL,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE manga_categories (
              manga_id TEXT NOT NULL,
              category_id TEXT NOT NULL,
              PRIMARY KEY (manga_id, category_id),
              FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE,
              FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
            );
            "#,
        ),
        M::up(
            r#"
            CREATE TABLE manga_history (
              manga_id TEXT PRIMARY KEY,
              accessed_at TEXT NOT NULL,
              FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE
            );
            "#,
        ),
        M::up(
            r#"
            CREATE TABLE reading_history (
              chapter_id TEXT PRIMARY KEY,
              completed_at TEXT NOT NULL,
              FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
            );
            INSERT INTO reading_history (chapter_id, completed_at)
              SELECT chapter_id, updated_at FROM reading_progress WHERE completed = 1;
            CREATE INDEX idx_reading_history_completed_at ON reading_history(completed_at DESC);
            "#,
        ),
        M::up(
            r#"
            ALTER TABLE chapters ADD COLUMN bookmarked INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE chapters ADD COLUMN page_offset INTEGER NOT NULL DEFAULT 0;
            CREATE TABLE manga_preferences (
              manga_id TEXT PRIMARY KEY,
              reading_mode TEXT,
              page_offset_default INTEGER,
              crop_borders INTEGER,
              filters_json TEXT,
              bg_color TEXT,
              direction TEXT,
              FOREIGN KEY (manga_id) REFERENCES manga(id) ON DELETE CASCADE
            );
            "#,
        )
        .down(
            r#"
            DROP TABLE IF EXISTS manga_preferences;
            ALTER TABLE chapters DROP COLUMN page_offset;
            ALTER TABLE chapters DROP COLUMN bookmarked;
            "#,
        ),
        M::up(
            r#"
            ALTER TABLE manga ADD COLUMN source_id TEXT NOT NULL DEFAULT 'mangadex';
            ALTER TABLE manga ADD COLUMN external_id TEXT;
            UPDATE manga SET external_id = id WHERE external_id IS NULL;
            ALTER TABLE chapters ADD COLUMN source_id TEXT NOT NULL DEFAULT 'mangadex';
            ALTER TABLE chapters ADD COLUMN external_id TEXT;
            UPDATE chapters SET external_id = id WHERE external_id IS NULL;
            CREATE INDEX idx_manga_source_external ON manga(source_id, external_id);
            CREATE INDEX idx_chapters_source_external ON chapters(source_id, external_id);
            "#,
        )
        .down(
            r#"
            DROP INDEX IF EXISTS idx_chapters_source_external;
            DROP INDEX IF EXISTS idx_manga_source_external;
            ALTER TABLE chapters DROP COLUMN external_id;
            ALTER TABLE chapters DROP COLUMN source_id;
            ALTER TABLE manga DROP COLUMN external_id;
            ALTER TABLE manga DROP COLUMN source_id;
            "#,
        ),
        M::up(
            "ALTER TABLE chapters ADD COLUMN page_offset_explicit INTEGER NOT NULL DEFAULT 0;
             UPDATE chapters SET page_offset_explicit = 1 WHERE page_offset = 1;",
        )
        .down("ALTER TABLE chapters DROP COLUMN page_offset_explicit;"),
        M::up(
            r#"
            CREATE TABLE IF NOT EXISTS user_profile (
              id TEXT PRIMARY KEY,
              data TEXT NOT NULL,
              schema_version INTEGER NOT NULL DEFAULT 2,
              updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS user_favorites (
              id TEXT PRIMARY KEY,
              category TEXT NOT NULL CHECK (category IN ('manga', 'characters', 'authors', 'groups')),
              target_id TEXT NOT NULL,
              name TEXT NOT NULL,
              subtitle TEXT,
              image_url TEXT,
              source TEXT NOT NULL DEFAULT 'local',
              sort_order INTEGER NOT NULL DEFAULT 0,
              created_at TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_user_favorites_cat_target
              ON user_favorites(category, target_id);
            CREATE INDEX IF NOT EXISTS idx_user_favorites_order
              ON user_favorites(category, sort_order, created_at);

            ALTER TABLE manga ADD COLUMN user_score REAL;
            ALTER TABLE manga ADD COLUMN reading_status TEXT;
            ALTER TABLE manga ADD COLUMN status_updated_at TEXT;
            ALTER TABLE followed_manga ADD COLUMN reading_status TEXT NOT NULL DEFAULT 'reading';
            ALTER TABLE followed_manga ADD COLUMN status_updated_at TEXT;

            UPDATE followed_manga
            SET reading_status = COALESCE(
              (SELECT CASE LOWER(REPLACE(TRIM(m.mal_status), '-', '_'))
                WHEN 'reading' THEN 'reading'
                WHEN 'currently_reading' THEN 'reading'
                WHEN 'completed' THEN 'completed'
                WHEN 'on_hold' THEN 'on_hold'
                WHEN 'dropped' THEN 'dropped'
                WHEN 'plan_to_read' THEN 'plan_to_read'
                WHEN 're_reading' THEN 're_reading'
                WHEN 'rereading' THEN 're_reading'
                ELSE NULL
              END FROM manga m WHERE m.id = followed_manga.manga_id),
              'reading'
            ),
            status_updated_at = COALESCE(last_checked_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));

            CREATE INDEX IF NOT EXISTS idx_followed_manga_status
              ON followed_manga(reading_status, status_updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_manga_reading_status
              ON manga(reading_status, status_updated_at DESC);
            "#,
        )
        .down(
            r#"
            DROP INDEX IF EXISTS idx_manga_reading_status;
            DROP INDEX IF EXISTS idx_followed_manga_status;
            ALTER TABLE followed_manga DROP COLUMN status_updated_at;
            ALTER TABLE followed_manga DROP COLUMN reading_status;
            ALTER TABLE manga DROP COLUMN status_updated_at;
            ALTER TABLE manga DROP COLUMN reading_status;
            ALTER TABLE manga DROP COLUMN user_score;
            DROP INDEX IF EXISTS idx_user_favorites_order;
            DROP INDEX IF EXISTS idx_user_favorites_cat_target;
            DROP TABLE IF EXISTS user_favorites;
            DROP TABLE IF EXISTS user_profile;
            "#,
        ),
        M::up("CREATE TABLE chapter_catalog (manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE, language TEXT NOT NULL, ratings TEXT NOT NULL, PRIMARY KEY(manga_id, language, ratings));")
            .down("DROP TABLE chapter_catalog;"),
        M::up("CREATE TABLE local_pages(chapter_id TEXT REFERENCES chapters(id) ON DELETE CASCADE, page_index INTEGER, data BLOB NOT NULL, PRIMARY KEY(chapter_id,page_index))").down("DROP TABLE local_pages"),
        M::up("CREATE TABLE peer_parts(hash TEXT PRIMARY KEY,data BLOB NOT NULL);
               CREATE TABLE peer_devices(id TEXT PRIMARY KEY,name TEXT NOT NULL,address TEXT NOT NULL);
               CREATE TABLE peer_baselines(peer TEXT NOT NULL,book TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(peer,book));")
            .down("DROP TABLE peer_baselines; DROP TABLE peer_devices; DROP TABLE peer_parts;"),

        M::up(crate::reading_home::CATEGORY_VIEW).down("DROP VIEW reading_categories"),
        M::up(crate::reading_home::RECONCILE).down("SELECT 1"),
        M::up("ALTER TABLE manga ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';")
            .down("ALTER TABLE manga DROP COLUMN tags_json;"),
    ])
}

fn compute_best_streak_days(dates: &[String]) -> i32 {
    let mut parsed = BTreeSet::new();
    for date_str in dates {
        if let Ok(d) = NaiveDate::parse_from_str(date_str.trim(), "%Y-%m-%d") {
            parsed.insert(d);
        }
    }
    let mut best = 0i32;
    let mut current = 0i32;
    let mut prev: Option<NaiveDate> = None;
    for day in parsed {
        if prev.and_then(|p| p.succ_opt()) == Some(day) {
            current += 1;
        } else {
            current = 1;
        }
        if current > best {
            best = current;
        }
        prev = Some(day);
    }
    best
}

fn chapter_milestone_title(target: i32) -> &'static str {
    match target {
        1 => "Primeiro Capítulo",
        10 => "Leitor Iniciante",
        50 => "Leitor Assíduo",
        100 => "Centenário",
        500 => "Veterano",
        1000 => "Lenda",
        _ => "Marco de Leitura",
    }
}

fn manga_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Manga> {
    let tags = row
        .get::<_, String>("tags_json")
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
        .unwrap_or_default();
    Ok(Manga {
        id: row.get(0)?,
        title: row.get(1)?,
        description: row.get(2)?,
        author: row.get(3)?,
        cover_art_id: row.get(4)?,
        cover_filename: row.get(5)?,
        cover_url: row.get(6)?,
        status: row.get(7)?,
        original_language: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        mal_id: row.get(11)?,
        mal_score: row.get(12)?,
        mal_status: row.get(13)?,
        followed: row.get::<_, i64>(14)? == 1,
        tags,
    })
}

fn chapter_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Chapter> {
    Ok(Chapter {
        id: row.get(0)?,
        manga_id: row.get(1)?,
        volume: row.get(2)?,
        chapter: row.get(3)?,
        title: row.get(4)?,
        translated_language: row.get(5)?,
        scanlator_group: row.get(6)?,
        external_url: row.get(7)?,
        publish_at: row.get(8)?,
        readable_at: row.get(9)?,
        pages: row.get(10)?,
        read: row.get::<_, i64>(11)? == 1,
        is_new: row.get::<_, i64>(12)? == 1,
        bookmarked: row.get::<_, i64>(13).unwrap_or(0) == 1,
        page_offset: row.get::<_, i64>(14).unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    fn setup_test_db() -> Database {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();
        let db = Database {
            conn: std::sync::Arc::new(Mutex::new(conn)),
        };
        db.seed_settings().unwrap();
        db
    }

    fn seed_manga_and_chapters(db: &Database) {
        let conn = db.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO manga (id, title, status, created_at, updated_at) VALUES ('m1', 'Manga 1', 'ongoing', '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        for i in 1..=4 {
            let group = if i <= 2 {
                Some("Group A")
            } else if i == 3 {
                Some("Group B")
            } else {
                None
            };
            conn.execute(
                "INSERT INTO chapters (id, manga_id, volume, chapter, title, translated_language, scanlator_group, readable_at, read)
                 VALUES (?1, 'm1', '1', ?2, ?3, 'pt-br', ?4, '2026-01-01', 0)",
                params![format!("c{i}"), i.to_string(), format!("Cap {i}"), group],
            )
            .unwrap();
        }
    }

    #[test]
    fn continue_reading_includes_unfinished_chapters() {
        let db = setup_test_db();
        seed_manga_and_chapters(&db);
        assert!(db.last_reading_position().unwrap().is_none());
        db.save_progress("c1", 1, false).unwrap();
        db.save_progress("c2", 4, false).unwrap();
        let last = db.last_reading_position().unwrap().unwrap();
        assert_eq!(last.chapter_id, "c2");
        assert_eq!(last.manga_id, "m1");
        assert_eq!(last.page, 4);
    }

    #[test]
    fn completed_catalog_preserves_local_state_and_rolls_back_failed_refresh() {
        let db = setup_test_db();
        seed_manga_and_chapters(&db);
        let ratings = vec!["safe".to_owned()];
        db.toggle_chapter_bookmark("c1").unwrap();
        db.save_progress("c1", 9, false).unwrap();
        let mut batch = db.chapters("m1", "pt-br").unwrap();
        assert!(!db.catalog_complete("m1", "pt-br", &ratings).unwrap());
        let mut extra = batch[0].clone();
        extra.id = "extra".into();
        batch.push(extra);
        let mut bad = batch[0].clone();
        bad.id = "invalid".into();
        bad.manga_id = "missing".into();
        batch.push(bad);
        assert!(db.save_catalog("m1", "pt-br", &ratings, &batch).is_err());
        assert_eq!(db.chapters("m1", "pt-br").unwrap().len(), 4);
        assert!(!db.catalog_complete("m1", "pt-br", &ratings).unwrap());
        batch.pop();
        assert_eq!(
            db.save_catalog("m1", "pt-br", &ratings, &batch)
                .unwrap()
                .len(),
            1
        );
        assert!(db.catalog_complete("m1", "pt-br", &ratings).unwrap());
        assert!(!db.catalog_complete("m1", "en", &ratings).unwrap());
        assert!(!db.catalog_complete("m1", "pt-br", &[]).unwrap());
        assert!(db
            .chapters("m1", "pt-br")
            .unwrap()
            .iter()
            .any(|c| c.id == "c1" && c.bookmarked));
        assert_eq!(db.progress("c1").unwrap().page_index, 9);
    }

    #[test]
    fn migration_and_rollback_work() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();
        migrations().to_version(&mut conn, 6).unwrap();
        migrations().to_latest(&mut conn).unwrap();
    }

    #[test]
    fn mark_previous_chapters_read_is_idempotent() {
        let db = setup_test_db();
        seed_manga_and_chapters(&db);

        let affected = db.mark_previous_chapters_read("m1", "pt-br", "c3").unwrap();
        assert_eq!(affected, vec!["c1".to_string(), "c2".to_string()]);

        let affected_again = db.mark_previous_chapters_read("m1", "pt-br", "c3").unwrap();
        assert!(affected_again.is_empty());

        let chapters = db.chapters("m1", "pt-br").unwrap();
        assert!(chapters[0].read);
        assert!(chapters[1].read);
        assert!(!chapters[2].read);
        assert!(!chapters[3].read);
    }

    #[test]
    fn scanlator_groups_and_bookmarks_and_offset() {
        let db = setup_test_db();
        seed_manga_and_chapters(&db);

        let groups = db.get_scanlator_groups("m1", "pt-br").unwrap();
        assert_eq!(
            groups,
            vec!["".to_string(), "Group A".to_string(), "Group B".to_string()]
        );

        assert!(db.toggle_chapter_bookmark("c1").unwrap());
        assert!(!db.toggle_chapter_bookmark("c1").unwrap());
        assert!(db.toggle_chapter_bookmark("c2").unwrap());

        db.set_chapter_page_offset("c2", 1).unwrap();
        let chapters = db.chapters("m1", "pt-br").unwrap();
        assert!(!chapters[0].bookmarked);
        assert!(chapters[1].bookmarked);
        assert_eq!(chapters[1].page_offset, 1);
    }

    #[test]
    fn reader_state_survives_reopening_the_database() {
        let path = std::env::temp_dir().join(format!("mangaba-reader-{}.db", uuid::Uuid::new_v4()));
        {
            let db = Database::open(path.clone()).unwrap();
            seed_manga_and_chapters(&db);
            db.save_progress("c2", 60, false).unwrap();
            db.set_chapter_page_offset("c2", 1).unwrap();
            db.save_manga_preferences(&MangaPreferences {
                manga_id: "m1".into(),
                reading_mode: Some("double".into()),
                page_offset_default: Some(1),
                crop_borders: Some(true),
                filters_json: None,
                bg_color: Some("#F4ECD8".into()),
                direction: Some("rtl".into()),
            })
            .unwrap();
        }
        let reopened = Database::open(path.clone()).unwrap();
        assert_eq!(reopened.progress("c2").unwrap().page_index, 60);
        assert_eq!(reopened.chapters("m1", "pt-br").unwrap()[1].page_offset, 1);
        let prefs = reopened.resolve_reader_preferences("m1").unwrap();
        assert_eq!(
            (prefs.reading_mode.as_str(), prefs.direction.as_str()),
            ("double", "rtl")
        );
        assert!(prefs.crop_borders);
        assert_eq!(prefs.bg_color, "#F4ECD8");
        assert_eq!(reopened.chapters("m1", "pt-br").unwrap()[0].page_offset, 1);
        reopened.set_chapter_page_offset("c1", 0).unwrap();
        assert_eq!(reopened.chapters("m1", "pt-br").unwrap()[0].page_offset, 0);
        drop(reopened);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn reader_preferences_cascade() {
        let db = setup_test_db();
        seed_manga_and_chapters(&db);

        let resolved = db.resolve_reader_preferences("m1").unwrap();
        assert!(!resolved.has_manga_override);
        assert_eq!(resolved.reading_mode, "scroll");
        assert_eq!(resolved.direction, "ltr");

        db.save_manga_preferences(&MangaPreferences {
            manga_id: "m1".to_string(),
            reading_mode: Some("double".to_string()),
            page_offset_default: Some(1),
            crop_borders: Some(true),
            filters_json: None,
            bg_color: Some("#F4ECD8".to_string()),
            direction: Some("rtl".to_string()),
        })
        .unwrap();

        let resolved = db.resolve_reader_preferences("m1").unwrap();
        assert!(resolved.has_manga_override);
        assert_eq!(resolved.reading_mode, "double");
        assert_eq!(resolved.page_offset_default, 1);
        assert!(resolved.crop_borders);
        assert_eq!(resolved.bg_color, "#F4ECD8");
        assert_eq!(resolved.direction, "rtl");

        db.delete_manga_preferences("m1").unwrap();
        let resolved = db.resolve_reader_preferences("m1").unwrap();
        assert!(!resolved.has_manga_override);
        assert_eq!(resolved.reading_mode, "scroll");
    }

    fn insert_manga_row(db: &Database, id: &str, title: &str) {
        let now = "2026-11-20T12:00:00Z".to_string();
        db.upsert_manga(&Manga {
            id: id.to_string(),
            title: title.to_string(),
            tags: vec![],
            description: None,
            author: Some("Author".to_string()),
            cover_art_id: None,
            cover_filename: None,
            cover_url: Some(format!(
                "https://uploads.mangadex.org/covers/{id}/cover.256.jpg"
            )),
            status: "ongoing".to_string(),
            original_language: Some("ja".to_string()),
            followed: false,
            created_at: now.clone(),
            updated_at: now,
            mal_id: None,
            mal_score: None,
            mal_status: None,
        })
        .unwrap();
    }

    #[test]
    fn migration_v10_rollback_and_reupgrade_preserve_clean_schema() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_latest(&mut conn).unwrap();
        migrations().to_version(&mut conn, 9).unwrap();
        migrations().to_version(&mut conn, 6).unwrap();
        migrations().to_latest(&mut conn).unwrap();

        let table_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('user_profile', 'user_favorites')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(table_exists, 2);
    }

    #[test]
    fn showcase_excludes_search_cache_and_handles_empty_mean_score() {
        let db = setup_test_db();
        // Search-cache only manga (not followed, reading_status = NULL)
        insert_manga_row(&db, "search-only", "Search Cache Title");

        let empty_showcase = db.get_profile_showcase_data("local", None).unwrap();
        assert_eq!(empty_showcase.total_entries, 0);
        assert_eq!(empty_showcase.chapters, 0);
        assert_eq!(empty_showcase.volumes, 0);
        assert_eq!(empty_showcase.days, 0.0);
        assert_eq!(empty_showcase.avg_minutes_per_chapter, 5);
        assert!(empty_showcase.is_estimated);
        assert_eq!(empty_showcase.mean_score, None);
        assert_eq!(empty_showcase.sync_state, "local");
        assert!(empty_showcase.recent_updates.is_empty());

        // Followed manga defaults to reading
        insert_manga_row(&db, "m-read", "Followed Reading");
        db.follow_manga("m-read", "pt-br").unwrap();

        // Unfollowed MangaDex status (e.g. dropped/completed) works without polluting followed_manga
        insert_manga_row(&db, "m-dropped", "Unfollowed Dropped");
        db.set_manga_reading_status("m-dropped", "dropped", Some("2026-11-22T10:00:00Z"))
            .unwrap();

        // Upsert manga again (simulating search cache refresh) preserves reading_status and user_score
        db.set_manga_user_score("m-read", Some(9.0)).unwrap();
        insert_manga_row(&db, "m-read", "Followed Reading Updated");

        let showcase = db.get_profile_showcase_data("local", None).unwrap();
        assert_eq!(showcase.total_entries, 2);
        assert_eq!(showcase.status_counts.reading, 1);
        assert_eq!(showcase.status_counts.dropped, 1);
        assert_eq!(showcase.mean_score, Some(9.0));
        assert!(db.get_followed_manga("m-dropped").unwrap().is_none());
        assert!(db.get_followed_manga("search-only").unwrap().is_none());
    }

    #[test]
    fn showcase_computes_volumes_days_recent_updates_and_achievements() {
        let db = setup_test_db();
        insert_manga_row(&db, "m1", "Manga Um");
        db.follow_manga("m1", "pt-br").unwrap();
        db.set_manga_reading_status("m1", "re_reading", Some("2026-11-19T12:00:00Z"))
            .unwrap();

        {
            let conn = db.conn.lock().unwrap();
            let chapters_data = [
                ("c1", Some("1"), "1", "2026-11-20T10:00:00Z"),
                ("c2", Some("1"), "2", "2026-11-21T10:00:00Z"),
                ("c3", Some("2"), "3", "2026-11-22T10:00:00Z"),
                ("c4", None, "4", "2026-11-22T12:00:00Z"),
            ];
            for (cid, vol, num, ts) in chapters_data {
                conn.execute(
                    "INSERT INTO chapters (id, manga_id, volume, chapter, title, translated_language, read)
                     VALUES (?1, 'm1', ?2, ?3, ?4, 'pt-br', 1)",
                    params![cid, vol, num, format!("Cap {num}")],
                )
                .unwrap();
                conn.execute(
                    "INSERT INTO reading_history (chapter_id, completed_at) VALUES (?1, ?2)",
                    params![cid, ts],
                )
                .unwrap();
            }
        }

        db.update_settings(serde_json::json!({ "avg_minutes_per_chapter": 12 }))
            .unwrap();
        let showcase = db
            .get_profile_showcase_data("mangadex", Some("leitor_br".to_string()))
            .unwrap();

        assert_eq!(showcase.chapters, 4);
        assert_eq!(showcase.volumes, 2);
        assert_eq!(showcase.avg_minutes_per_chapter, 12);
        assert!((showcase.days - (4.0 * 12.0 / 1440.0)).abs() < 1e-6);
        assert_eq!(showcase.reread, 1);
        assert_eq!(showcase.status_counts.re_reading, 1);
        assert_eq!(showcase.recent_updates.len(), 3);
        assert_eq!(
            showcase.recent_updates[0].chapter_number.as_deref(),
            Some("4")
        );
        assert_eq!(showcase.sync_state, "mangadex");
        assert_eq!(showcase.username.as_deref(), Some("leitor_br"));

        let ach_chap_1 = showcase
            .achievements
            .iter()
            .find(|a| a.id == "chapters-1")
            .unwrap();
        assert!(ach_chap_1.unlocked);
        let ach_reread_1 = showcase
            .achievements
            .iter()
            .find(|a| a.id == "rereads-1")
            .unwrap();
        assert!(ach_reread_1.unlocked);
        let ach_streak_3 = showcase
            .achievements
            .iter()
            .find(|a| a.id == "streak-3")
            .unwrap();
        assert!(ach_streak_3.unlocked);
        let ach_streak_7 = showcase
            .achievements
            .iter()
            .find(|a| a.id == "streak-7")
            .unwrap();
        assert!(!ach_streak_7.unlocked);
        assert_eq!(ach_streak_7.progress, 3);
    }

    #[test]
    fn user_favorites_supports_four_categories_and_preserves_local_over_mangadex() {
        let db = setup_test_db();
        let now = "2026-11-22T00:00:00Z".to_string();
        for (idx, cat) in ["manga", "characters", "authors", "groups"]
            .iter()
            .enumerate()
        {
            db.add_user_favorite(&UserFavorite {
                id: format!("fav-{cat}"),
                category: (*cat).to_string(),
                target_id: format!("target-{cat}"),
                name: format!("Local {cat}"),
                subtitle: Some("Sub".to_string()),
                image_url: None,
                source: "local".to_string(),
                sort_order: idx as i32,
                created_at: now.clone(),
            })
            .unwrap();
        }

        // Invalid category rejected
        assert!(db
            .add_user_favorite(&UserFavorite {
                id: "bad".to_string(),
                category: "anime".to_string(),
                target_id: "x".to_string(),
                name: "Bad".to_string(),
                subtitle: None,
                image_url: None,
                source: "local".to_string(),
                sort_order: 0,
                created_at: now.clone(),
            })
            .is_err());

        // Reconciling MangaDex groups preserves existing local group & adds/removes mangadex ones
        db.reconcile_mangadex_group_favorites(&[
            ("target-groups".to_string(), "MD Renamed".to_string(), None),
            (
                "g-md-2".to_string(),
                "ScanBR".to_string(),
                Some("https://scanbr.example".to_string()),
            ),
        ])
        .unwrap();

        let showcase = db.get_profile_showcase_data("local", None).unwrap();
        assert_eq!(showcase.favorites.manga.len(), 1);
        assert_eq!(showcase.favorites.characters.len(), 1);
        assert_eq!(showcase.favorites.authors.len(), 1);
        assert_eq!(showcase.favorites.groups.len(), 2);
        let local_group = showcase
            .favorites
            .groups
            .iter()
            .find(|g| g.target_id == "target-groups")
            .unwrap();
        assert_eq!(local_group.source, "local");
        assert_eq!(local_group.name, "Local groups");
    }

    #[test]
    fn avg_minutes_per_chapter_validation() {
        let db = setup_test_db();
        assert!(db
            .update_settings(serde_json::json!({ "avg_minutes_per_chapter": 0 }))
            .is_err());
        assert!(db
            .update_settings(serde_json::json!({ "avg_minutes_per_chapter": 121 }))
            .is_err());
        db.update_settings(serde_json::json!({ "avg_minutes_per_chapter": 10 }))
            .unwrap();
        assert_eq!(db.get_settings().unwrap().avg_minutes_per_chapter, 10);
    }

    #[test]
    fn showcase_excludes_unfollowed_search_cache_user_score_from_mean_score() {
        let db = setup_test_db();
        insert_manga_row(&db, "search-cache-scored", "Search Cache Scored");
        // Simulate stale/direct user_score on an unfollowed search-cache manga (reading_status = NULL)
        db.set_manga_user_score("search-cache-scored", Some(9.0))
            .unwrap();

        let showcase = db.get_profile_showcase_data("local", None).unwrap();
        assert_eq!(showcase.total_entries, 0);
        assert_eq!(showcase.mean_score, None);

        // Now add a library manga with a score of 7.0 and verify search-cache score does not leak
        insert_manga_row(&db, "lib-manga", "Library Manga");
        db.follow_manga("lib-manga", "pt-br").unwrap();
        db.set_manga_user_score("lib-manga", Some(7.0)).unwrap();

        let showcase_with_lib = db.get_profile_showcase_data("local", None).unwrap();
        assert_eq!(showcase_with_lib.total_entries, 1);
        assert_eq!(showcase_with_lib.mean_score, Some(7.0));
    }

    #[test]
    fn migration_v10_backfills_rfc3339_status_updated_at() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_version(&mut conn, 9).unwrap();
        conn.execute(
            "INSERT INTO manga (id, title, created_at, updated_at)
             VALUES ('m-v9', 'V9 Manga', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO followed_manga (manga_id, preferred_language, last_checked_at, notify_enabled)
             VALUES ('m-v9', 'pt-br', NULL, 1)",
            [],
        )
        .unwrap();

        migrations().to_latest(&mut conn).unwrap();

        let ts: String = conn
            .query_row(
                "SELECT status_updated_at FROM followed_manga WHERE manga_id = 'm-v9'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(ts.contains('T'), "expected RFC3339 'T' separator, got {ts}");
        assert!(ts.ends_with('Z'), "expected RFC3339 'Z' suffix, got {ts}");
        assert!(chrono::DateTime::parse_from_rfc3339(&ts).is_ok());
    }

    #[test]
    fn migrated_details_are_available_offline_before_tag_hydration() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations().to_version(&mut conn, 9).unwrap();
        conn.execute(
            "INSERT INTO manga (id, title, author, status, created_at, updated_at)
             VALUES ('legacy', 'Legacy', 'Author', 'ongoing', '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        migrations().to_latest(&mut conn).unwrap();
        let db = Database {
            conn: Arc::new(Mutex::new(conn)),
        };
        let manga = db.cached_manga_details("legacy").unwrap().unwrap();
        assert_eq!(manga.title, "Legacy");
        assert!(manga.tags.is_empty());
    }

    #[test]
    fn upsert_manga_persists_tags_and_preserves_on_empty_refresh() {
        let db = setup_test_db();
        let now = "2026-11-25T12:00:00Z".to_string();
        let mut manga = Manga {
            id: "m-tags".to_string(),
            title: "Tagged Manga".to_string(),
            description: None,
            author: Some("Author".to_string()),
            cover_art_id: None,
            cover_filename: None,
            cover_url: None,
            status: "ongoing".to_string(),
            original_language: Some("ja".to_string()),
            followed: false,
            created_at: now.clone(),
            updated_at: now.clone(),
            mal_id: Some(42),
            mal_score: Some(8.5),
            mal_status: Some("reading".into()),
            tags: vec!["Fantasy".to_string(), "Adventure".to_string()],
        };
        db.upsert_manga(&manga).unwrap();
        db.follow_manga("m-tags", "pt-br").unwrap();

        let loaded = db.get_manga("m-tags").unwrap().unwrap();
        assert_eq!(
            loaded.tags,
            vec!["Fantasy".to_string(), "Adventure".to_string()]
        );

        let followed = db.followed().unwrap();
        assert_eq!(followed.len(), 1);
        assert_eq!(
            followed[0].manga.tags,
            vec!["Fantasy".to_string(), "Adventure".to_string()]
        );

        // Simulate search cache upsert with empty tags — existing tags must remain intact
        manga.mal_id = None;
        manga.mal_score = None;
        manga.mal_status = None;
        manga.tags = vec![];
        db.upsert_manga(&manga).unwrap();
        let reloaded = db.get_manga("m-tags").unwrap().unwrap();
        assert_eq!(reloaded.mal_id, Some(42));
        assert_eq!(reloaded.mal_score, Some(8.5));
        assert_eq!(reloaded.mal_status.as_deref(), Some("reading"));
        assert_eq!(
            reloaded.tags,
            vec!["Fantasy".to_string(), "Adventure".to_string()]
        );
    }
}
