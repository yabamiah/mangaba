use crate::AppState;
use rusqlite::params;
use serde::Deserialize;
use tauri::{
    ipc::{InvokeBody, Request},
    State,
};

#[derive(Deserialize)]
pub struct LocalChapter {
    id: String,
    title: String,
    pages: u32,
}

fn local_id(id: &str) -> bool {
    id.strip_prefix("local-")
        .and_then(|s| uuid::Uuid::parse_str(s).ok())
        .is_some()
}

#[tauri::command]
pub fn stage_local_page(state: State<'_, AppState>, request: Request<'_>) -> Result<(), String> {
    let header = |name| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or("Página inválida")
    };
    let id = header("x-chapter")?;
    let index: u32 = header("x-page")?.parse().map_err(|_| "Página inválida")?;
    let InvokeBody::Raw(data) = request.body() else {
        return Err("Imagem inválida".into());
    };
    if !local_id(id) || data.is_empty() {
        return Err("Imagem inválida".into());
    }
    state
        .db
        .conn
        .lock()
        .unwrap()
        .execute(
            "INSERT INTO staged_pages VALUES (?1,?2,?3)",
            params![id, index, data],
        )
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn discard_local_import(
    state: State<'_, AppState>,
    chapters: Vec<String>,
) -> Result<(), String> {
    let db = state.db.conn.lock().unwrap();
    for id in chapters {
        db.execute("DELETE FROM staged_pages WHERE chapter_id=?1", [id])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn finish_local_import(
    state: State<'_, AppState>,
    title: String,
    author: Option<String>,
    cover: Option<String>,
    chapters: Vec<LocalChapter>,
) -> Result<String, String> {
    register(&state.db, title, author, cover, chapters)
}

fn register(
    database: &crate::database::Database,
    title: String,
    author: Option<String>,
    cover: Option<String>,
    chapters: Vec<LocalChapter>,
) -> Result<String, String> {
    if title.trim().is_empty() || chapters.is_empty() {
        return Err("Obra sem capítulos".into());
    }
    let id = format!("local-{}", uuid::Uuid::new_v4());
    let mut db = database.conn.lock().unwrap();
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let now = chrono::Utc::now().to_rfc3339();
    let write = || -> anyhow::Result<()> {
        tx.execute("INSERT INTO manga(id,title,author,cover_url,status,created_at,updated_at) VALUES(?1,?2,?3,?4,'unknown',?5,?5)",params![id,title,author,cover,now])?;
        tx.execute("INSERT INTO followed_manga(manga_id,preferred_language,notify_enabled,last_checked_at) VALUES(?1,'und',0,?2)",params![id,now])?;
        for (index, ch) in chapters.iter().enumerate() {
            anyhow::ensure!(local_id(&ch.id) && ch.pages > 0, "Capítulo inválido");
            tx.execute("INSERT INTO chapters(id,manga_id,chapter,title,translated_language,pages) VALUES(?1,?2,?3,?4,'und',?5)",params![ch.id,id,(index+1).to_string(),ch.title,ch.pages])?;
            let n = tx.execute("INSERT INTO local_pages SELECT * FROM staged_pages WHERE chapter_id=?1 AND page_index>=0 AND page_index<?2",params![ch.id,ch.pages])?;
            anyhow::ensure!(n == ch.pages as usize, "Importação incompleta");
            tx.execute("DELETE FROM staged_pages WHERE chapter_id=?1", [&ch.id])?;
        }
        Ok(())
    };
    write().map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub fn local_author_titles(
    state: State<'_, AppState>,
    author: String,
    query: String,
) -> Result<Vec<crate::models::Manga>, String> {
    let ids = {
        let conn = state.db.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id FROM manga WHERE id LIKE 'local-%' AND author=?1 AND instr(lower(title),lower(?2))>0 ORDER BY title").map_err(|e|e.to_string())?;
        let rows = stmt
            .query_map(params![author, query], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(|e| e.to_string())?
    };
    let mut titles = Vec::new();
    for id in ids {
        if let Some(manga) = state.db.get_manga(&id).map_err(|e| e.to_string())? {
            titles.push(manga);
        }
    }
    Ok(titles)
}

#[tauri::command]
pub fn edit_local_manga(
    state: State<'_, AppState>,
    manga_id: String,
    title: String,
    author: String,
    cover: Option<String>,
) -> Result<(), String> {
    if !local_id(&manga_id) || title.trim().is_empty() {
        return Err("Informe um título para a obra local.".into());
    }
    if cover.as_ref().is_some_and(|image| {
        !image.starts_with("data:image/jpeg;base64,") || image.len() > 2_000_000
    }) {
        return Err("Imagem de capa inválida.".into());
    }
    let count = state.db.conn.lock().unwrap().execute(
        "UPDATE manga SET title=?2,author=NULLIF(?3,''),cover_url=COALESCE(?4,cover_url),updated_at=?5 WHERE id=?1",
        params![manga_id,title.trim(),author.trim(),cover,chrono::Utc::now().to_rfc3339()]
    ).map_err(|e|e.to_string())?;
    if count == 0 {
        return Err("Obra local não encontrada.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn delete_local_manga(state: State<'_, AppState>, manga_id: String) -> Result<(), String> {
    remove_local(&state.db, &manga_id).map_err(|e| e.to_string())
}

fn remove_local(database: &crate::database::Database, id: &str) -> anyhow::Result<()> {
    anyhow::ensure!(local_id(id), "Selecione uma obra local.");
    let mut conn = database.conn.lock().unwrap();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM reading_progress WHERE chapter_id IN (SELECT id FROM chapters WHERE manga_id=?1)", [id])?;
    tx.execute("DELETE FROM chapters WHERE manga_id=?1", [id])?;
    tx.execute("DELETE FROM followed_manga WHERE manga_id=?1", [id])?;
    tx.execute("DELETE FROM peer_baselines WHERE book=?1", [id])?;
    tx.execute("DELETE FROM cover_cache WHERE manga_id=?1", [id])?;
    anyhow::ensure!(
        tx.execute("DELETE FROM manga WHERE id=?1", [id])? == 1,
        "Obra local não encontrada."
    );
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{backup, database::Database, models::Category};
    #[test]
    fn local_import_commits_all_pages_and_supports_library_operations() {
        let db = Database::open(":memory:".into()).unwrap();
        let chapter = format!("local-{}", uuid::Uuid::new_v4());
        db.conn
            .lock()
            .unwrap()
            .execute("INSERT INTO staged_pages VALUES(?1,0,X'CAFE')", [&chapter])
            .unwrap();
        let import = |pages| {
            register(
                &db,
                "Comic".into(),
                None,
                None,
                vec![LocalChapter {
                    id: chapter.clone(),
                    title: "Opening".into(),
                    pages,
                }],
            )
        };
        assert!(import(2).is_err());
        assert!(db.followed().unwrap().is_empty());
        let manga = import(1).unwrap();
        assert!(!db.followed().unwrap()[0].notify_enabled);
        assert!(db.toggle_chapter_bookmark(&chapter).unwrap());
        db.save_progress(&chapter, 0, true).unwrap();
        db.upsert_category(&Category {
            id: "test".into(),
            name: "Shelf".into(),
            color: "red".into(),
            icon: "heart".into(),
            sort_order: 0,
        })
        .unwrap();
        db.set_manga_categories(&manga, &["test".into()]).unwrap();
        assert!(db.chapters(&manga, "und").unwrap()[0].bookmarked);
        let mut conn = db.conn.lock().unwrap();
        let exported = backup::export(&mut conn, None).unwrap();
        backup::import(&mut conn, &exported, true).unwrap();
        let bytes: Vec<u8> = conn
            .query_row(
                "SELECT data FROM local_pages WHERE chapter_id=?1",
                [&chapter],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(bytes, vec![0xca, 0xfe]);
        drop(conn);
        assert!(remove_local(&db, "remote").is_err());
        remove_local(&db, &manga).unwrap();
        assert!(db.get_manga(&manga).unwrap().is_none());
        assert_eq!(
            db.conn
                .lock()
                .unwrap()
                .query_row("SELECT COUNT(*) FROM local_pages", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}
