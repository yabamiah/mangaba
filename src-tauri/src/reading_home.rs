use crate::AppState;
use anyhow::Result;
use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::State;

pub const RECONCILE: &str = include_str!("reading_shelves.sql");
pub const CATEGORY_VIEW: &str = "
CREATE VIEW reading_categories AS
SELECT id, name, status, row_number() OVER (PARTITION BY status ORDER BY seq) AS rank FROM (
 SELECT id, name, rowid AS seq, CASE lower(trim(name))
 WHEN 'lendo' THEN 'Lendo' WHEN 'planejado' THEN 'Planejado' WHEN 'pausado' THEN 'Pausado'
 WHEN 'completo' THEN 'Completo' WHEN 'dropado' THEN 'Dropado' WHEN 'relendo' THEN 'Relendo'
 END AS status FROM categories
) WHERE status IS NOT NULL;";

#[derive(Serialize)]
pub struct Item {
    manga_id: String,
    title: String,
    cover: Option<String>,
    shelf: Option<String>,
    chapter_id: Option<String>,
    chapter: Option<String>,
    volume: Option<String>,
    chapter_title: Option<String>,
    page: Option<i64>,
    pages: Option<i64>,
    updated_at: Option<String>,
}
#[derive(Serialize)]
pub struct Home {
    recent: Option<Item>,
    shelves: Vec<Item>,
}

fn load(conn: &Connection) -> Result<Home> {
    let mut stmt = conn.prepare("
        WITH progress AS (
            SELECT c.manga_id, c.id, c.chapter, c.volume, c.title, c.pages, p.page_index, p.updated_at,
                   row_number() OVER (PARTITION BY c.manga_id ORDER BY p.updated_at DESC,p.rowid DESC) AS pos,
                   row_number() OVER (ORDER BY p.updated_at DESC,p.rowid DESC) AS latest
            FROM reading_progress p JOIN chapters c ON c.id=p.chapter_id
        ), assignments AS (
            SELECT mc.manga_id, rc.status FROM manga_categories mc JOIN reading_categories rc ON rc.id=mc.category_id
        )
        SELECT m.id,m.title,m.cover_url,a.status,p.id,p.chapter,p.volume,p.title,p.page_index,p.pages,p.updated_at,p.latest
        FROM manga m LEFT JOIN progress p ON p.manga_id=m.id AND p.pos=1
        LEFT JOIN assignments a ON a.manga_id=m.id
        WHERE p.latest=1 OR (a.status IN ('Lendo','Planejado','Pausado') AND EXISTS
            (SELECT 1 FROM followed_manga f WHERE f.manga_id=m.id))
        ORDER BY p.updated_at DESC,m.title COLLATE NOCASE,m.id")?;
    let mut rows = stmt.query([])?;
    let mut home = Home {
        recent: None,
        shelves: vec![],
    };
    while let Some(row) = rows.next()? {
        let item = Item {
            manga_id: row.get(0)?,
            title: row.get(1)?,
            cover: row.get(2)?,
            shelf: row.get(3)?,
            chapter_id: row.get(4)?,
            chapter: row.get(5)?,
            volume: row.get(6)?,
            chapter_title: row.get(7)?,
            page: row.get(8)?,
            pages: row.get(9)?,
            updated_at: row.get(10)?,
        };
        if row.get::<_, Option<i64>>(11)? == Some(1) {
            home.recent = Some(item);
        } else {
            home.shelves.push(item);
        }
    }
    Ok(home)
}

#[tauri::command]
pub fn reading_home(state: State<'_, AppState>) -> Result<Home, String> {
    load(&state.db.conn.lock().unwrap()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn move_reading_shelf(
    state: State<'_, AppState>,
    manga_id: String,
    shelf: String,
) -> Result<Home, String> {
    let mut conn = state.db.conn.lock().unwrap();
    move_shelf(&mut conn, &manga_id, &shelf).map_err(|e| e.to_string())
}

fn move_shelf(conn: &mut Connection, manga_id: &str, shelf: &str) -> Result<Home> {
    let (color, icon) = match shelf {
        "Lendo" => ("#22c55e", "flame"),
        "Planejado" => ("#8b5cf6", "bookmark"),
        "Pausado" => ("#f59e0b", "clock"),
        _ => anyhow::bail!("Categoria de leitura inválida"),
    };
    let tx = conn.transaction()?;
    tx.execute("INSERT INTO categories(id,name,color,icon,sort_order,created_at,updated_at)
            SELECT ?1,?2,?3,?4,(SELECT COALESCE(MAX(sort_order),0)+1 FROM categories),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
            WHERE NOT EXISTS(SELECT 1 FROM reading_categories WHERE status=?2)",
            params![uuid::Uuid::new_v4().to_string(),shelf,color,icon])?;
    tx.execute("DELETE FROM manga_categories WHERE manga_id=?1 AND category_id IN (SELECT id FROM reading_categories)",[&manga_id])?;
    tx.execute(
        "INSERT INTO manga_categories SELECT ?1,id FROM reading_categories WHERE status=?2",
        params![manga_id, shelf],
    )?;
    tx.execute("INSERT OR IGNORE INTO followed_manga(manga_id,preferred_language,notify_enabled)
            SELECT id,CASE WHEN id LIKE 'local-%' THEN 'und' ELSE 'pt-br' END,0 FROM manga WHERE id=?1",[&manga_id])?;
    let home = load(&tx)?;
    tx.commit()?;
    Ok(home)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;

    #[test]
    fn merged_reading_shelf_retains_books_and_custom_links() -> Result<()> {
        let db = Database::open(":memory:".into())?;
        let mut conn = db.conn.lock().unwrap();
        assert!(load(&conn)?.recent.is_none());
        conn.execute_batch("
          INSERT INTO manga(id,title,created_at,updated_at) VALUES ('d','Dorohedoro','',''),('g','GTO','','');
          INSERT INTO followed_manga(manga_id) VALUES ('d'),('g');
          INSERT INTO categories VALUES ('a','Lendo','','',0,'',''),('b',' lendo ','','',1,'',''),('tag','Favoritos','','',2,'','');
          INSERT INTO manga_categories VALUES ('d','a'),('g','b'),('g','tag');
          INSERT INTO chapters(id,manga_id,volume,chapter,translated_language,pages) VALUES('c','d','23','142','pt-br',30);
          INSERT INTO reading_progress VALUES('c',19,0,'2026-11-29T08:00:00Z');
        ")?;
        conn.execute_batch(RECONCILE)?;
        conn.execute_batch(RECONCILE)?;
        let home = load(&conn)?;
        let recent = home.recent.unwrap();
        assert_eq!(
            (recent.manga_id.as_str(), recent.page, recent.pages),
            ("d", Some(19), Some(30))
        );
        assert_eq!(home.shelves.len(), 1);
        assert_eq!(home.shelves[0].title, "GTO");
        assert_eq!(home.shelves[0].shelf.as_deref(), Some("Lendo"));
        assert!(move_shelf(&mut conn, "g", "Inválida").is_err());
        let moved = move_shelf(&mut conn, "g", "Pausado")?;
        assert_eq!(moved.shelves[0].shelf.as_deref(), Some("Pausado"));
        assert_eq!(
            conn.query_row(
                "SELECT count(*) FROM manga_categories WHERE manga_id='g' AND category_id='tag'",
                [],
                |r| r.get::<_, i64>(0)
            )?,
            1
        );
        Ok(())
    }
}
