use crate::database::Database;
use anyhow::{ensure, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};

#[derive(Serialize, Deserialize, Clone)]
pub struct Page {
    pub len: u64,
    pub hash: String,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Chapter {
    pub id: String,
    pub number: String,
    pub title: String,
    pub pages: Vec<Page>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Book {
    pub id: String,
    pub title: String,
    author: Option<String>,
    cover: Option<String>,
    categories: Vec<crate::models::Category>,
    pub chapters: Vec<Chapter>,
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_id(id: &str) -> bool {
    id.strip_prefix("local-")
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .is_some()
}
pub fn validate(books: &[Book]) -> Result<()> {
    let mut ids = HashSet::new();
    ensure!(!books.is_empty(), "Selecione pelo menos uma obra.");
    for b in books {
        ensure!(
            valid_id(&b.id) && ids.insert(&b.id) && !b.chapters.is_empty(),
            "Obra local inválida"
        );
        for c in &b.chapters {
            ensure!(
                valid_id(&c.id) && ids.insert(&c.id) && !c.pages.is_empty(),
                "Capítulo inválido"
            );
            for p in &c.pages {
                ensure!(
                    p.len > 0
                        && p.len <= super::wire::LIMIT as u64
                        && p.hash.len() == 64
                        && p.hash.bytes().all(|x| x.is_ascii_hexdigit()),
                    "Página inválida ou grande demais"
                );
            }
        }
    }
    Ok(())
}
pub fn manifest(db: &Database, ids: &[String]) -> Result<Vec<Book>> {
    let mut books = vec![];
    for id in ids {
        ensure!(valid_id(id), "Somente obras locais podem ser enviadas");
        let m = db
            .get_manga(id)?
            .ok_or_else(|| anyhow::anyhow!("Obra ausente"))?;
        let chapters = db.chapters(id, "und")?;
        let mut out = vec![];
        for c in chapters {
            let conn = db.conn.lock().unwrap();
            let mut stmt = conn.prepare(
                "SELECT page_index,data FROM local_pages WHERE chapter_id=? ORDER BY page_index",
            )?;
            let mut rows = stmt.query([&c.id])?;
            let mut pages = vec![];
            while let Some(row) = rows.next()? {
                ensure!(
                    row.get::<_, usize>(0)? == pages.len(),
                    "Capítulo incompleto"
                );
                let data = row.get_ref(1)?.as_blob()?;
                pages.push(Page {
                    len: data.len() as u64,
                    hash: digest(data),
                });
            }
            ensure!(
                Some(pages.len() as i64) == c.pages,
                "Páginas ausentes no desktop"
            );
            out.push(Chapter {
                id: c.id,
                number: c.chapter.unwrap_or_default(),
                title: c.title.unwrap_or_default(),
                pages,
            });
        }
        let cats = db.get_categories()?;
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT category_id FROM manga_categories WHERE manga_id=?")?;
        let links = stmt
            .query_map([id], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<HashSet<_>>>()?;
        books.push(Book {
            id: id.clone(),
            title: m.title,
            author: m.author,
            cover: m.cover_url,
            categories: cats.into_iter().filter(|c| links.contains(&c.id)).collect(),
            chapters: out,
        });
    }
    validate(&books)?;
    Ok(books)
}
pub fn usable(db: &Database, c: &Chapter, i: usize) -> Result<bool> {
    let conn = db.conn.lock().unwrap();
    let page = &c.pages[i];
    let mut stmt=conn.prepare("SELECT data FROM local_pages WHERE chapter_id=?1 AND page_index=?2 UNION ALL SELECT data FROM peer_parts WHERE hash=?3")?;
    let mut rows = stmt.query(params![c.id, i, page.hash])?;
    while let Some(row) = rows.next()? {
        let data = row.get_ref(0)?.as_blob()?;
        if data.len() as u64 == page.len && digest(data) == page.hash {
            return Ok(true);
        }
    }
    Ok(false)
}
// Returns one request per missing image, weighted by its positions in this chapter.
pub fn missing_images(
    db: &Database,
    c: &Chapter,
    check: impl Fn() -> Result<()>,
) -> Result<Vec<(usize, u64)>> {
    let mut pending = BTreeMap::<&str, usize>::new();
    let mut requests: Vec<(usize, u64)> = Vec::new();
    for (i, page) in c.pages.iter().enumerate() {
        check()?;
        if let Some(&slot) = pending.get(page.hash.as_str()) {
            requests[slot].1 += page.len;
        } else if !usable(db, c, i)? {
            pending.insert(&page.hash, requests.len());
            requests.push((i, page.len));
        }
    }
    Ok(requests)
}
pub fn stage(db: &Database, p: &Page, bytes: &[u8]) -> Result<()> {
    ensure!(
        bytes.len() as u64 == p.len && digest(bytes) == p.hash,
        "Falha na integridade da página"
    );
    db.conn.lock().unwrap().execute(
        "INSERT OR REPLACE INTO peer_parts VALUES(?1,?2)",
        params![p.hash, bytes],
    )?;
    Ok(())
}
pub fn publish(db: &Database, b: &Book, c: &Chapter) -> Result<()> {
    let mut conn = db.conn.lock().unwrap();
    let tx = conn.transaction()?;
    let now = chrono::Utc::now().to_rfc3339();
    tx.execute("INSERT OR IGNORE INTO manga(id,title,author,cover_url,status,created_at,updated_at) VALUES(?1,?2,?3,?4,'unknown',?5,?5)",params![b.id,b.title,b.author,b.cover,now])?;
    tx.execute("INSERT OR IGNORE INTO followed_manga(manga_id,preferred_language,notify_enabled,last_checked_at) VALUES(?1,'und',0,?2)",params![b.id,now])?;
    for cat in &b.categories {
        tx.execute("INSERT OR IGNORE INTO categories(id,name,color,icon,sort_order,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?6)",params![cat.id,cat.name,cat.color,cat.icon,cat.sort_order,now])?;
        tx.execute(
            "INSERT OR IGNORE INTO manga_categories VALUES(?1,?2)",
            params![b.id, cat.id],
        )?;
    }
    tx.execute_batch(crate::reading_home::RECONCILE)?;
    tx.execute("INSERT OR IGNORE INTO chapters(id,manga_id,chapter,title,translated_language,pages) VALUES(?1,?2,?3,?4,'und',?5)",params![c.id,b.id,c.number,c.title,c.pages.len()])?;
    ensure!(
        tx.query_row("SELECT manga_id FROM chapters WHERE id=?", [&c.id], |r| {
            r.get::<_, String>(0)
        })? == b.id,
        "Conflito de identificador de capítulo"
    );
    for (i, p) in c.pages.iter().enumerate() {
        tx.execute(
            "INSERT OR REPLACE INTO local_pages SELECT ?1,?2,data FROM peer_parts WHERE hash=?3",
            params![c.id, i, p.hash],
        )?;
        ensure!(
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM local_pages WHERE chapter_id=?1 AND page_index=?2)",
                params![c.id, i],
                |r| r.get::<_, bool>(0)
            )?,
            "Página ausente"
        );
    }
    tx.execute(
        "DELETE FROM local_pages WHERE chapter_id=?1 AND page_index>=?2",
        params![c.id, c.pages.len()],
    )?;
    tx.execute(
        "UPDATE chapters SET pages=?2 WHERE id=?1",
        params![c.id, c.pages.len()],
    )?;
    for p in &c.pages {
        tx.execute("DELETE FROM peer_parts WHERE hash=?", [&p.hash])?;
    }
    tx.commit()?;
    Ok(())
}
#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq, Eq)]
pub struct Marks {
    pub read: bool,
    pub favorite: bool,
    pub page: Option<i64>,
}
#[derive(Debug, Serialize, Deserialize, Clone, Default, PartialEq, Eq)]
pub struct Reading {
    pub active: Option<String>,
    pub marks: BTreeMap<String, Marks>,
}
pub fn snapshot(conn: &Connection, b: &Book) -> Result<Reading> {
    let mut state = Reading::default();
    let mut latest = None;
    for c in &b.chapters {
        let (m,time)=conn.query_row("SELECT c.read,c.bookmarked,p.page_index,p.updated_at FROM chapters c LEFT JOIN reading_progress p ON p.chapter_id=c.id WHERE c.id=?1 AND c.manga_id=?2",params![c.id,b.id],|r|Ok((Marks{read:r.get(0)?,favorite:r.get(1)?,page:r.get(2)?},r.get::<_,Option<String>>(3)?)))?;
        if time.is_some() && time > latest {
            latest = time;
            state.active = Some(c.id.clone());
        }
        state.marks.insert(c.id.clone(), m);
    }
    Ok(state)
}
pub fn baseline(db: &Database, peer: &str, b: &Book) -> Result<Reading> {
    let raw: Option<String> = db
        .conn
        .lock()
        .unwrap()
        .query_row(
            "SELECT state FROM peer_baselines WHERE peer=?1 AND book=?2",
            params![peer, b.id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(match raw {
        Some(v) => serde_json::from_str(&v)?,
        None => Reading::default(),
    })
}
fn choose<T: PartialEq + Clone>(base: &T, desktop: &T, mobile: &T, prefer_mobile: bool) -> T {
    if desktop == base || (mobile != base && prefer_mobile) {
        mobile.clone()
    } else {
        desktop.clone()
    }
}
fn position(s: &Reading) -> Option<(&str, i64)> {
    s.active
        .as_deref()
        .and_then(|id| Some((id, s.marks.get(id)?.page?)))
}
pub fn conflicts(base: &Reading, d: &Reading, m: &Reading) -> bool {
    let (a, b, c) = (position(base), position(d), position(m));
    a != b && a != c && b != c
}
pub fn position_label(b: &Book, s: &Reading) -> String {
    position(s)
        .and_then(|(id, p)| {
            b.chapters
                .iter()
                .find(|c| c.id == id)
                .map(|c| format!("Cap. {} · pág. {}", c.number, p + 1))
        })
        .unwrap_or_else(|| "Sem leitura".into())
}
pub fn merge(b: &Book, base: &Reading, d: &Reading, m: &Reading, mobile: bool) -> Reading {
    let selected = choose(&position(base), &position(d), &position(m), mobile);
    let mut out = Reading {
        active: selected.map(|x| x.0.to_owned()),
        ..Default::default()
    };
    for c in &b.chapters {
        let default = Marks::default();
        let a = base.marks.get(&c.id).unwrap_or(&default);
        let left = &d.marks[&c.id];
        let right = &m.marks[&c.id];
        out.marks.insert(
            c.id.clone(),
            Marks {
                read: choose(&a.read, &left.read, &right.read, mobile),
                favorite: choose(&a.favorite, &left.favorite, &right.favorite, mobile),
                page: if selected.is_some_and(|p| p.0 == c.id) {
                    selected.map(|p| p.1)
                } else {
                    choose(&a.page, &left.page, &right.page, mobile)
                },
            },
        );
    }
    out
}
pub fn apply(
    db: &Database,
    b: &Book,
    expected: &Reading,
    next: &Reading,
    baseline_peer: Option<&str>,
) -> Result<()> {
    let mut conn = db.conn.lock().unwrap();
    let tx = conn.transaction()?;
    ensure!(
        snapshot(&tx, b)? == *expected,
        "Leitura alterada durante a sincronização. Sincronize novamente."
    );
    ensure!(
        next.marks.len() == b.chapters.len()
            && next
                .active
                .as_ref()
                .is_none_or(|id| next.marks.get(id).is_some_and(|m| m.page.is_some())),
        "Progresso inválido"
    );
    let now = chrono::Utc::now().to_rfc3339();
    let mut ordered = b.chapters.iter().collect::<Vec<_>>();
    ordered.sort_by_key(|c| next.active.as_ref() == Some(&c.id));
    let moved = next.active != expected.active
        || b.chapters.iter().any(|c| {
            next.marks.get(&c.id).map(|m| m.page) != expected.marks.get(&c.id).map(|m| m.page)
        });
    for c in ordered {
        let n = next
            .marks
            .get(&c.id)
            .ok_or_else(|| anyhow::anyhow!("Capítulo ausente"))?;
        let old = &expected.marks[&c.id];
        ensure!(
            n.page
                .is_none_or(|p| p >= 0 && (p as usize) < c.pages.len()),
            "Posição de página inválida"
        );
        tx.execute(
            "UPDATE chapters SET read=?1,bookmarked=?2 WHERE id=?3",
            params![n.read, n.favorite, c.id],
        )?;
        if n.read != old.read {
            if n.read {
                tx.execute(
                    "INSERT OR IGNORE INTO reading_history VALUES(?1,?2)",
                    params![c.id, now],
                )?;
            } else {
                tx.execute("DELETE FROM reading_history WHERE chapter_id=?", [&c.id])?;
            }
        }
        if let Some(page) = n.page {
            if old.page != n.page || (moved && next.active.as_ref() == Some(&c.id)) {
                let time = if next.active.as_ref() == Some(&c.id) {
                    chrono::Utc::now().to_rfc3339()
                } else {
                    now.clone()
                };
                tx.execute("INSERT INTO reading_progress VALUES(?1,?2,?3,?4) ON CONFLICT(chapter_id) DO UPDATE SET page_index=excluded.page_index,completed=excluded.completed,updated_at=excluded.updated_at",params![c.id,page,n.read,time])?;
            } else if old.read != n.read {
                tx.execute(
                    "UPDATE reading_progress SET completed=?2 WHERE chapter_id=?1",
                    params![c.id, n.read],
                )?;
            }
        } else if old.page.is_some() {
            tx.execute("DELETE FROM reading_progress WHERE chapter_id=?", [&c.id])?;
        }
    }
    if let Some(peer) = baseline_peer {
        tx.execute(
            "INSERT OR REPLACE INTO peer_baselines VALUES(?1,?2,?3)",
            params![peer, b.id, serde_json::to_string(next)?],
        )?;
    }
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Category;
    fn database() -> Database {
        Database::open(":memory:".into()).unwrap()
    }
    fn book() -> Book {
        let id = || format!("local-{}", uuid::Uuid::new_v4());
        Book {
            id: id(),
            title: "EPUB de teste".into(),
            author: None,
            cover: None,
            categories: vec![Category {
                id: "estante".into(),
                name: "Estante".into(),
                icon: "heart".into(),
                color: "red".into(),
                sort_order: 0,
            }],
            chapters: vec![Chapter {
                id: id(),
                number: "1".into(),
                title: "Um".into(),
                pages: [b"a", b"b", b"c"]
                    .iter()
                    .map(|x| Page {
                        len: 1,
                        hash: digest(*x),
                    })
                    .collect(),
            }],
        }
    }
    #[test]
    fn interrupted_chapter_resumes_after_restart_and_is_published_atomically() {
        let path = std::env::temp_dir().join(format!("peer-{}.db", uuid::Uuid::new_v4()));
        let b = book();
        let c = &b.chapters[0];
        {
            let db = Database::open(path.clone()).unwrap();
            stage(&db, &c.pages[0], b"a").unwrap();
            assert!(stage(&db, &c.pages[1], b"x").is_err());
            assert!(publish(&db, &b, c).is_err());
            assert!(db.followed().unwrap().is_empty());
        }
        {
            let db = Database::open(path.clone()).unwrap();
            assert!(usable(&db, c, 0).unwrap());
            assert!(!usable(&db, c, 1).unwrap());
            stage(&db, &c.pages[1], b"b").unwrap();
            stage(&db, &c.pages[2], b"c").unwrap();
            publish(&db, &b, c).unwrap();
            publish(&db, &b, c).unwrap();
            assert!(db.followed().unwrap()[0]
                .category_ids
                .contains(&"estante".into()));
            assert_eq!(db.chapters(&b.id, "und").unwrap().len(), 1);
            let manifest = manifest(&db, std::slice::from_ref(&b.id)).unwrap();
            assert_eq!(manifest[0].chapters[0].pages[1].hash, digest(b"b"));
        }
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn repeated_pages_are_requested_once_and_keep_their_positions() {
        let db = database();
        let mut b = book();
        let pages = &mut b.chapters[0].pages;
        pages.push(pages[0].clone());
        let c = &b.chapters[0];
        stage(&db, &c.pages[1], b"b").unwrap();
        assert_eq!(missing_images(&db, c, || Ok(())).unwrap(), [(0, 2), (2, 1)]);
        stage(&db, &c.pages[0], b"a").unwrap();
        stage(&db, &c.pages[2], b"c").unwrap();
        publish(&db, &b, c).unwrap();
        assert!(missing_images(&db, c, || Ok(())).unwrap().is_empty());
        assert_eq!(
            manifest(&db, std::slice::from_ref(&b.id)).unwrap()[0].chapters[0].pages[3].hash,
            digest(b"a")
        );
    }
    #[test]
    fn conflict_choice_preserves_reread_and_merges_independent_marks() {
        let db = database();
        let b = book();
        let c = &b.chapters[0];
        for (i, p) in c.pages.iter().enumerate() {
            stage(&db, p, &[b'a' + i as u8]).unwrap()
        }
        publish(&db, &b, c).unwrap();
        db.save_progress(&c.id, 1, false).unwrap();
        let base = snapshot(&db.conn.lock().unwrap(), &b).unwrap();
        let mut d = base.clone();
        d.marks.get_mut(&c.id).unwrap().page = Some(2);
        d.marks.get_mut(&c.id).unwrap().favorite = true;
        let mut m = base.clone();
        m.marks.get_mut(&c.id).unwrap().page = Some(0);
        m.marks.get_mut(&c.id).unwrap().read = true;
        assert!(conflicts(&base, &d, &m));
        let choice = merge(&b, &base, &d, &m, true);
        assert_eq!(position(&choice), Some((c.id.as_str(), 0)));
        assert!(choice.marks[&c.id].read && choice.marks[&c.id].favorite);
        apply(&db, &b, &base, &choice, Some("peer")).unwrap();
        assert!(apply(&db, &b, &base, &d, None).is_err());
        let mut removed = choice.clone();
        removed.marks.get_mut(&c.id).unwrap().favorite = false;
        removed.marks.get_mut(&c.id).unwrap().read = false;
        let merged = merge(&b, &choice, &choice, &removed, false);
        apply(&db, &b, &choice, &merged, None).unwrap();
        let chapter = db.chapters(&b.id, "und").unwrap().remove(0);
        assert!(!chapter.read && !chapter.bookmarked);
        assert_eq!(baseline(&db, "peer", &b).unwrap(), choice);
    }
}
