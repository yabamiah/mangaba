//! Versioned portable backup format. Only explicitly listed fields cross the file boundary.
use anyhow::{bail, ensure, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{DateTime, Utc};
use rusqlite::{params_from_iter, Connection};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupManga {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub author: Option<String>,
    pub cover_art_id: Option<String>,
    pub cover_filename: Option<String>,
    pub cover_url: Option<String>,
    pub status: String,
    pub original_language: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub mal_id: Option<i64>,
    pub mal_score: Option<f64>,
    pub mal_status: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupChapter {
    pub id: String,
    pub manga_id: String,
    pub volume: Option<String>,
    pub chapter: Option<String>,
    pub title: Option<String>,
    pub translated_language: String,
    pub scanlator_group: Option<String>,
    pub external_url: Option<String>,
    pub publish_at: Option<String>,
    pub readable_at: Option<String>,
    pub pages: Option<i64>,
    pub read: bool,
    #[serde(default)]
    pub bookmarked: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupCategory {
    pub id: String,
    pub name: String,
    pub color: String,
    pub icon: String,
    pub sort_order: i32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BackupReadingProgress {
    pub chapter_id: String,
    pub page_index: i64,
    pub completed: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Follow {
    pub manga_id: String,
    pub preferred_language: String,
    pub notify_enabled: bool,
    pub last_checked_at: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub manga_id: String,
    pub category_id: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Access {
    pub manga_id: String,
    pub accessed_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Read {
    pub chapter_id: String,
    pub completed_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Library,
    Categories,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LocalPage {
    chapter_id: String,
    page_index: u32,
    data: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Backup {
    pub format: String,
    pub version: u32,
    pub app_version: String,
    pub created_at: String,
    pub kind: Kind,
    pub manga: Vec<BackupManga>,
    pub follows: Vec<Follow>,
    pub categories: Vec<BackupCategory>,
    pub links: Vec<Link>,
    pub chapters: Vec<BackupChapter>,
    pub progress: Vec<BackupReadingProgress>,
    pub accesses: Vec<Access>,
    pub reads: Vec<Read>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub local_pages: Vec<LocalPage>,
}
#[derive(Debug, Serialize)]
pub struct Preview {
    pub kind: Kind,
    pub created_at: String,
    pub manga: usize,
    pub categories: usize,
    pub chapters: usize,
    pub progress: usize,
    pub history: usize,
    pub manga_conflicts: usize,
    pub category_conflicts: usize,
}

// Explicit portable columns; never export settings, credentials, or cache paths.
const TABLES: &[(&str, &str, &str)] = &[
 ("manga", "manga", "id,title,description,author,cover_art_id,cover_filename,cover_url,status,original_language,created_at,updated_at,mal_id,mal_score,mal_status"),
 ("follows", "followed_manga", "manga_id,preferred_language,notify_enabled,last_checked_at"),
 ("categories", "categories", "id,name,color,icon,sort_order"),
 ("links", "manga_categories", "manga_id,category_id"),
 ("chapters", "chapters", "id,manga_id,volume,chapter,title,translated_language,scanlator_group,external_url,publish_at,readable_at,pages,read,bookmarked"),
 ("progress", "reading_progress", "chapter_id,page_index,completed,updated_at"),
 ("accesses", "manga_history", "manga_id,accessed_at"),
 ("reads", "reading_history", "chapter_id,completed_at"),
];
fn timestamp(s: &str) -> Result<()> {
    DateTime::parse_from_rfc3339(s)?;
    Ok(())
}
fn ids<'a>(values: impl Iterator<Item = &'a str>) -> Result<HashSet<&'a str>> {
    let mut set = HashSet::new();
    for id in values {
        ensure!(
            !id.trim().is_empty() && set.insert(id),
            "Invalid or duplicate identifier"
        );
    }
    Ok(set)
}
impl Backup {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.format == "mangaba" && self.version == 1,
            "Unsupported backup format or version"
        );
        timestamp(&self.created_at)?;
        let m = ids(self.manga.iter().map(|x| x.id.as_str()))?;
        let c = ids(self.chapters.iter().map(|x| x.id.as_str()))?;
        let cats = ids(self.categories.iter().map(|x| x.id.as_str()))?;
        ids(self.follows.iter().map(|x| x.manga_id.as_str()))?;
        ids(self.progress.iter().map(|x| x.chapter_id.as_str()))?;
        ids(self.accesses.iter().map(|x| x.manga_id.as_str()))?;
        ids(self.reads.iter().map(|x| x.chapter_id.as_str()))?;
        let mut links = HashSet::new();
        for x in &self.links {
            ensure!(
                m.contains(x.manga_id.as_str())
                    && cats.contains(x.category_id.as_str())
                    && links.insert((&x.manga_id, &x.category_id)),
                "Invalid category link"
            );
        }
        for x in &self.manga {
            ensure!(!x.title.trim().is_empty(), "Empty manga title");
            timestamp(&x.created_at)?;
            timestamp(&x.updated_at)?;
        }
        for x in &self.categories {
            ensure!(
                !x.name.trim().is_empty() && !x.color.is_empty() && !x.icon.is_empty(),
                "Invalid category"
            );
        }
        for x in &self.follows {
            ensure!(
                m.contains(x.manga_id.as_str()) && !x.preferred_language.is_empty(),
                "Invalid follow"
            );
            if let Some(t) = &x.last_checked_at {
                timestamp(t)?;
            }
        }
        for x in &self.chapters {
            ensure!(
                m.contains(x.manga_id.as_str())
                    && !x.translated_language.is_empty()
                    && x.pages.is_none_or(|p| p >= 0),
                "Invalid chapter"
            );
        }
        for x in &self.progress {
            ensure!(
                c.contains(x.chapter_id.as_str()) && x.page_index >= 0,
                "Invalid progress"
            );
            timestamp(&x.updated_at)?;
        }
        for x in &self.reads {
            ensure!(c.contains(x.chapter_id.as_str()), "Invalid reading history");
            timestamp(&x.completed_at)?;
        }
        for x in &self.accesses {
            ensure!(m.contains(x.manga_id.as_str()), "Invalid access history");
            timestamp(&x.accessed_at)?;
        }
        let local: std::collections::HashMap<_, _> = self
            .chapters
            .iter()
            .filter(|ch| ch.id.starts_with("local-"))
            .map(|ch| (ch.id.as_str(), ch.pages.unwrap_or(0)))
            .collect();
        let mut pages = HashSet::new();
        for page in &self.local_pages {
            ensure!(
                local
                    .get(page.chapter_id.as_str())
                    .is_some_and(|count| i64::from(page.page_index) < *count)
                    && pages.insert((&page.chapter_id, page.page_index))
                    && !page.data.is_empty(),
                "Invalid local page"
            );
        }
        ensure!(
            pages.len() as i64 == local.values().sum::<i64>(),
            "Missing local pages"
        );
        if self.kind == Kind::Categories {
            ensure!(!self.categories.is_empty(), "Select at least one category");
        }
        Ok(())
    }
}
pub fn export(conn: &mut Connection, selection: Option<Vec<String>>) -> Result<Backup> {
    let tx = conn.transaction()?;
    let mut value = serde_json::json!({"format":"mangaba","version":1,"app_version":env!("CARGO_PKG_VERSION"),"created_at":Utc::now().to_rfc3339(),"kind":if selection.is_some(){"categories"}else{"library"}});
    for (key, table, columns) in TABLES {
        let mut stmt = tx.prepare(&format!("SELECT {columns} FROM {table}"))?;
        let names: Vec<_> = columns.split(',').collect();
        let rows = stmt
            .query_map([], |row| {
                let mut obj = serde_json::Map::new();
                for (i, name) in names.iter().enumerate() {
                    let v = match row.get_ref(i)? {
                        rusqlite::types::ValueRef::Null => serde_json::Value::Null,
                        rusqlite::types::ValueRef::Integer(n)
                            if ["read", "bookmarked", "completed", "notify_enabled"]
                                .contains(name) =>
                        {
                            serde_json::json!(n != 0)
                        }
                        rusqlite::types::ValueRef::Integer(n) => serde_json::json!(n),
                        rusqlite::types::ValueRef::Real(n) => serde_json::json!(n),
                        rusqlite::types::ValueRef::Text(s) => {
                            serde_json::json!(String::from_utf8_lossy(s))
                        }
                        _ => unreachable!(),
                    };
                    obj.insert(name.to_string(), v);
                }
                Ok(serde_json::Value::Object(obj))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        value[key] = serde_json::json!(rows);
    }
    let mut b: Backup = serde_json::from_value(value)?;
    if let Some(selection) = selection {
        ensure!(
            !selection.is_empty()
                && selection
                    .iter()
                    .all(|id| b.categories.iter().any(|c| &c.id == id)),
            "Invalid category selection"
        );
        b.categories.retain(|c| selection.contains(&c.id));
        b.links.retain(|l| selection.contains(&l.category_id));
        let selected: HashSet<_> = b.links.iter().map(|l| l.manga_id.clone()).collect();
        b.manga.retain(|m| selected.contains(&m.id));
    } else {
        let reading_chapters: HashSet<_> = b
            .progress
            .iter()
            .map(|p| p.chapter_id.as_str())
            .chain(b.reads.iter().map(|r| r.chapter_id.as_str()))
            .collect();
        let selected: HashSet<_> = b
            .follows
            .iter()
            .map(|f| f.manga_id.clone())
            .chain(b.accesses.iter().map(|a| a.manga_id.clone()))
            .chain(b.links.iter().map(|l| l.manga_id.clone()))
            .chain(
                b.chapters
                    .iter()
                    .filter(|c| c.read || reading_chapters.contains(c.id.as_str()))
                    .map(|c| c.manga_id.clone()),
            )
            .collect();
        b.manga.retain(|m| selected.contains(&m.id));
    }
    let m: HashSet<_> = b.manga.iter().map(|x| x.id.clone()).collect();
    b.follows.retain(|x| m.contains(&x.manga_id));
    b.links.retain(|x| m.contains(&x.manga_id));
    b.chapters.retain(|x| m.contains(&x.manga_id));
    b.accesses.retain(|x| m.contains(&x.manga_id));
    let c: HashSet<_> = b.chapters.iter().map(|x| x.id.clone()).collect();
    b.progress.retain(|x| c.contains(&x.chapter_id));
    b.reads.retain(|x| c.contains(&x.chapter_id));
    {
        let mut stmt = tx.prepare(
            "SELECT page_index,data FROM local_pages WHERE chapter_id=?1 ORDER BY page_index",
        )?;
        for chapter in b.chapters.iter().filter(|ch| ch.id.starts_with("local-")) {
            for row in stmt.query_map([&chapter.id], |row| {
                Ok(LocalPage {
                    chapter_id: chapter.id.clone(),
                    page_index: row.get(0)?,
                    data: STANDARD.encode(row.get::<_, Vec<u8>>(1)?),
                })
            })? {
                b.local_pages.push(row?);
            }
        }
    }
    b.validate()?;
    tx.commit()?;
    Ok(b)
}
pub fn preview(conn: &Connection, b: &Backup) -> Result<Preview> {
    b.validate()?;
    let count = |table: &str, values: Vec<&str>| -> Result<usize> {
        let mut n = 0;
        for id in values {
            n += conn.query_row(
                &format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id=?1)"),
                [id],
                |r| r.get::<_, bool>(0),
            )? as usize;
        }
        Ok(n)
    };
    Ok(Preview {
        kind: b.kind.clone(),
        created_at: b.created_at.clone(),
        manga: b.manga.len(),
        categories: b.categories.len(),
        chapters: b.chapters.len(),
        progress: b.progress.len(),
        history: b.accesses.len() + b.reads.len(),
        manga_conflicts: count("manga", b.manga.iter().map(|x| x.id.as_str()).collect())?,
        category_conflicts: count(
            "categories",
            b.categories.iter().map(|x| x.id.as_str()).collect(),
        )?,
    })
}
pub fn import(conn: &mut Connection, b: &Backup, replace: bool) -> Result<Preview> {
    let summary = preview(conn, b)?;
    let tx = conn.transaction()?;
    if replace && b.kind == Kind::Library {
        tx.execute_batch("DELETE FROM reading_history; DELETE FROM manga_history; DELETE FROM reading_progress; DELETE FROM chapters; DELETE FROM manga_categories; DELETE FROM followed_manga; DELETE FROM categories; DELETE FROM manga;")?;
    }
    if replace && b.kind == Kind::Categories {
        for c in &b.categories {
            tx.execute("DELETE FROM manga_categories WHERE category_id=?1", [&c.id])?;
        }
    }
    let value = serde_json::to_value(b)?;
    for (key, table, columns) in TABLES {
        let names: Vec<_> = columns.split(',').collect();
        for row in value[key].as_array().unwrap() {
            // Chapter identifiers must never silently attach imported progress to a different manga.
            if *key == "chapters" {
                let existing: Option<String> = tx
                    .query_row(
                        "SELECT manga_id FROM chapters WHERE id=?1",
                        [row["id"].as_str().unwrap()],
                        |r| r.get(0),
                    )
                    .optional()?;
                if existing.is_some_and(|m| m != row["manga_id"].as_str().unwrap()) {
                    bail!("Chapter belongs to a different manga");
                }
            }
            let conflict=match *key {
 "chapters"=>"ON CONFLICT(id) DO UPDATE SET read=MAX(chapters.read,excluded.read)".to_string(),
 "categories" if replace=>format!("ON CONFLICT(id) DO UPDATE SET {}",names.iter().skip(1).map(|n|format!("{n}=excluded.{n}")).collect::<Vec<_>>().join(",")),
 "progress"=>"ON CONFLICT(chapter_id) DO UPDATE SET page_index=CASE WHEN julianday(excluded.updated_at)>julianday(reading_progress.updated_at) THEN excluded.page_index ELSE reading_progress.page_index END, completed=MAX(reading_progress.completed,excluded.completed), updated_at=CASE WHEN julianday(excluded.updated_at)>julianday(reading_progress.updated_at) THEN excluded.updated_at ELSE reading_progress.updated_at END".to_string(),
 "accesses"=>"ON CONFLICT(manga_id) DO UPDATE SET accessed_at=CASE WHEN julianday(excluded.accessed_at)>julianday(manga_history.accessed_at) THEN excluded.accessed_at ELSE manga_history.accessed_at END".to_string(),
 "reads"=>"ON CONFLICT(chapter_id) DO UPDATE SET completed_at=CASE WHEN julianday(excluded.completed_at)>julianday(reading_history.completed_at) THEN excluded.completed_at ELSE reading_history.completed_at END".to_string(),
 _=>"ON CONFLICT DO NOTHING".to_string() };
            let args: Vec<rusqlite::types::Value> = names
                .iter()
                .map(|n| match &row[*n] {
                    serde_json::Value::Null => rusqlite::types::Value::Null,
                    serde_json::Value::Bool(v) => (*v as i64).into(),
                    serde_json::Value::Number(n) => {
                        if let Some(i) = n.as_i64() {
                            i.into()
                        } else {
                            n.as_f64().unwrap().into()
                        }
                    }
                    serde_json::Value::String(s) => s.clone().into(),
                    _ => unreachable!(),
                })
                .collect();
            // Categories have internal timestamps deliberately excluded from the portable format.
            let (cols, placeholders) = if *key == "categories" {
                (
                    format!("{columns},created_at,updated_at"),
                    format!(
                        "{},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP",
                        vec!["?"; names.len()].join(",")
                    ),
                )
            } else {
                (columns.to_string(), vec!["?"; names.len()].join(","))
            };
            tx.execute(
                &format!("INSERT INTO {table} ({cols}) VALUES ({placeholders}) {conflict}"),
                params_from_iter(args),
            )?;
        }
    }
    for page in &b.local_pages {
        tx.execute(
            "INSERT OR IGNORE INTO local_pages VALUES(?1,?2,?3)",
            rusqlite::params![
                page.chapter_id,
                page.page_index,
                STANDARD.decode(&page.data)?
            ],
        )?;
    }
    tx.execute("UPDATE chapters SET read=1 WHERE id IN (SELECT chapter_id FROM reading_progress WHERE completed=1)",[])?;
    tx.execute_batch(crate::reading_home::RECONCILE)?;
    tx.commit()?;
    Ok(summary)
}
use rusqlite::OptionalExtension;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;
    fn db() -> Database {
        Database::open(std::path::PathBuf::from(":memory:")).unwrap()
    }
    fn fixture() -> Backup {
        serde_json::from_value(serde_json::json!({
            "format":"mangaba","version":1,"app_version":"0.2.0","created_at":"2026-11-21T12:00:00Z","kind":"library",
            "manga":[{"id":"m1","title":"Example","description":null,"author":null,"cover_art_id":null,"cover_filename":null,"cover_url":null,"status":"ongoing","original_language":"ja","created_at":"2026-11-20T12:00:00Z","updated_at":"2026-11-21T12:00:00Z","mal_id":null,"mal_score":null,"mal_status":null}],
            "follows":[{"manga_id":"m1","preferred_language":"pt-br","notify_enabled":true,"last_checked_at":null}],
            "categories":[{"id":"cat1","name":"Favorites","color":"#ffffff","icon":"heart","sort_order":0},{"id":"empty","name":"Empty","color":"#ffffff","icon":"heart","sort_order":1}],
            "links":[{"manga_id":"m1","category_id":"cat1"}],
            "chapters":[{"id":"ch1","manga_id":"m1","volume":null,"chapter":"1","title":null,"translated_language":"pt-br","scanlator_group":null,"external_url":null,"publish_at":null,"readable_at":null,"pages":10,"read":true}],
            "progress":[{"chapter_id":"ch1","page_index":4,"completed":false,"updated_at":"2026-11-21T12:00:00Z"}],
            "accesses":[{"manga_id":"m1","accessed_at":"2026-11-21T12:00:00Z"}],
            "reads":[{"chapter_id":"ch1","completed_at":"2026-11-21T12:00:00Z"}]
        })).unwrap()
    }
    fn normalized(b: &Backup) -> serde_json::Value {
        let mut v = serde_json::to_value(b).unwrap();
        // Each export records its own writer version and creation time.
        v.as_object_mut().unwrap().remove("app_version");
        v["created_at"] = serde_json::Value::Null;
        for (key, _, _) in TABLES {
            v[key]
                .as_array_mut()
                .unwrap()
                .sort_by_key(|x| x.to_string());
        }
        v
    }
    #[test]
    fn roundtrip_and_idempotent_merge() {
        let db = db();
        let mut conn = db.conn.lock().unwrap();
        let b = fixture();
        import(&mut conn, &b, false).unwrap();
        import(&mut conn, &b, false).unwrap();
        assert_eq!(
            normalized(&b),
            normalized(&export(&mut conn, None).unwrap())
        );
        let mut newer = b.clone();
        newer.progress[0].page_index = 8;
        newer.progress[0].updated_at = "2026-11-22T12:00:00Z".into();
        newer.follows[0].preferred_language = "en".into();
        newer.categories[0].name = "Changed".into();
        newer.chapters[0].read = false;
        import(&mut conn, &newer, false).unwrap();
        let restored = export(&mut conn, None).unwrap();
        assert_eq!(restored.progress[0].page_index, 8);
        assert!(restored.chapters[0].read);
        assert_eq!(restored.follows[0].preferred_language, "pt-br");
        assert!(restored.categories.iter().any(|c| c.name == "Favorites"));
        import(&mut conn, &b, false).unwrap();
        assert_eq!(export(&mut conn, None).unwrap().progress[0].page_index, 8);
    }
    #[test]
    fn category_selection_and_scoped_replacement() {
        let db = db();
        let mut conn = db.conn.lock().unwrap();
        import(&mut conn, &fixture(), false).unwrap();
        conn.execute(
            "INSERT INTO categories VALUES ('other','Other','#fff','heart',2,'now','now')",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO manga_categories VALUES ('m1','other')", [])
            .unwrap();
        let selected = export(&mut conn, Some(vec!["cat1".into(), "empty".into()])).unwrap();
        assert_eq!(selected.links.len(), 1);
        assert_eq!(selected.manga.len(), 1);
        assert_eq!(selected.progress.len(), 1);
        let empty = export(&mut conn, Some(vec!["empty".into()])).unwrap();
        assert!(empty.manga.is_empty());
        let mut changed = selected;
        changed.links.clear();
        changed.categories[0].name = "Updated".into();
        import(&mut conn, &changed, true).unwrap();
        assert_eq!(
            conn.query_row(
                "SELECT COUNT(*) FROM manga_categories WHERE category_id='other'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
        assert_eq!(
            conn.query_row(
                "SELECT COUNT(*) FROM manga_categories WHERE category_id='cat1'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM followed_manga", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn replacement_validation_and_rollback() {
        let db = db();
        let mut conn = db.conn.lock().unwrap();
        let b = fixture();
        import(&mut conn, &b, false).unwrap();
        let before = normalized(&export(&mut conn, None).unwrap());
        let mut invalid = b.clone();
        invalid.links[0].category_id = "missing".into();
        assert!(import(&mut conn, &invalid, true).is_err());
        invalid = b.clone();
        invalid.version = 99;
        assert!(import(&mut conn, &invalid, true).is_err());
        assert_eq!(before, normalized(&export(&mut conn, None).unwrap()));
        conn.execute_batch("CREATE TRIGGER fail_import BEFORE INSERT ON chapters BEGIN SELECT RAISE(ABORT, 'injected failure'); END;").unwrap();
        assert!(import(&mut conn, &b, true).is_err());
        assert_eq!(before, normalized(&export(&mut conn, None).unwrap()));
        conn.execute_batch("DROP TRIGGER fail_import").unwrap();
        let mut replacement = b.clone();
        replacement.categories.pop();
        replacement.progress[0].page_index = 1;
        import(&mut conn, &replacement, true).unwrap();
        assert_eq!(
            normalized(&replacement),
            normalized(&export(&mut conn, None).unwrap())
        );
    }
    #[test]
    fn historical_manga_outside_collection_survives() {
        let db = db();
        let mut conn = db.conn.lock().unwrap();
        let mut b = fixture();
        b.follows.clear();
        import(&mut conn, &b, false).unwrap();
        let exported = export(&mut conn, None).unwrap();
        assert_eq!(exported.manga.len(), 1);
        assert_eq!(exported.reads.len(), 1);
        assert!(exported.follows.is_empty());
        let mut invalid = b;
        invalid.progress[0].page_index = -1;
        assert!(invalid.validate().is_err());
    }
}
