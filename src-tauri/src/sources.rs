use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use anyhow::Result;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::mangadex::MangaDexClient;
use crate::models::{Chapter, Manga, MangaFilters, MangaResult};

#[allow(dead_code)]
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
pub struct SourceMetadata {
    pub id: String,
    pub name: String,
    pub domains: Vec<String>,
    pub languages: Vec<String>,
    pub capabilities: Vec<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/lib/bindings/")]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BlockReason {
    RateLimited { retry_after_secs: Option<u64> },
    LoginRequired,
    AntiBotChallenge,
    LayoutChangedOrInvalid,
}

pub fn classify_http_response(
    status: u16,
    retry_after: Option<&str>,
    body: &str,
) -> Option<BlockReason> {
    if status == 429 {
        let retry_after_secs = retry_after.and_then(|v| v.trim().parse::<u64>().ok());
        return Some(BlockReason::RateLimited { retry_after_secs });
    }
    if status == 401 {
        return Some(BlockReason::LoginRequired);
    }
    let lower = body.to_ascii_lowercase();
    if status == 403 || status == 503 {
        if lower.contains("cf-browser-verification")
            || lower.contains("cloudflare")
            || lower.contains("just a moment")
            || lower.contains("turnstile")
            || lower.contains("captcha")
        {
            return Some(BlockReason::AntiBotChallenge);
        }
        if status == 403 && (lower.contains("login") || lower.contains("unauthorized")) {
            return Some(BlockReason::LoginRequired);
        }
    }
    None
}

#[allow(dead_code)]
pub trait SourceConnector: Send + Sync {
    fn metadata(&self) -> SourceMetadata;

    fn extract_id_from_url(&self, url: &str) -> Option<String>;

    fn search<'a>(
        &'a self,
        query: &'a str,
        filters: &'a MangaFilters,
    ) -> BoxFuture<'a, Result<Vec<MangaResult>>>;

    fn get_manga<'a>(&'a self, external_id: &'a str) -> BoxFuture<'a, Result<Manga>>;

    fn get_chapters<'a>(
        &'a self,
        external_id: &'a str,
        language: &'a str,
    ) -> BoxFuture<'a, Result<Vec<Chapter>>>;

    fn get_chapter_pages<'a>(
        &'a self,
        external_chapter_id: &'a str,
    ) -> BoxFuture<'a, Result<Vec<String>>>;
}

#[allow(dead_code)]
pub struct MangaDexConnector {
    client: Arc<MangaDexClient>,
}

impl MangaDexConnector {
    pub fn new(client: Arc<MangaDexClient>) -> Self {
        Self { client }
    }
}

impl SourceConnector for MangaDexConnector {
    fn metadata(&self) -> SourceMetadata {
        SourceMetadata {
            id: "mangadex".to_string(),
            name: "MangaDex".to_string(),
            domains: vec!["mangadex.org".to_string(), "api.mangadex.org".to_string()],
            languages: vec!["pt-br".to_string(), "en".to_string(), "es".to_string()],
            capabilities: vec![
                "search".to_string(),
                "url_import".to_string(),
                "chapters".to_string(),
                "pages".to_string(),
            ],
            enabled: true,
        }
    }

    fn extract_id_from_url(&self, url: &str) -> Option<String> {
        if !url.contains("mangadex.org") {
            return None;
        }
        let re = regex::Regex::new(
            r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}",
        )
        .ok()?;
        re.find(url).map(|m| m.as_str().to_string())
    }

    fn search<'a>(
        &'a self,
        query: &'a str,
        filters: &'a MangaFilters,
    ) -> BoxFuture<'a, Result<Vec<MangaResult>>> {
        Box::pin(async move { self.client.search_manga(query, filters, 0, 24, None).await })
    }

    fn get_manga<'a>(&'a self, external_id: &'a str) -> BoxFuture<'a, Result<Manga>> {
        Box::pin(async move { self.client.get_manga(external_id).await })
    }

    fn get_chapters<'a>(
        &'a self,
        external_id: &'a str,
        language: &'a str,
    ) -> BoxFuture<'a, Result<Vec<Chapter>>> {
        Box::pin(async move { self.client.get_chapters(external_id, language, &[]).await })
    }

    fn get_chapter_pages<'a>(
        &'a self,
        external_chapter_id: &'a str,
    ) -> BoxFuture<'a, Result<Vec<String>>> {
        Box::pin(async move { self.client.get_chapter_pages(external_chapter_id).await })
    }
}

pub struct SourceRegistry {
    connectors: HashMap<String, Arc<dyn SourceConnector>>,
}

impl SourceRegistry {
    pub fn new() -> Self {
        Self {
            connectors: HashMap::new(),
        }
    }

    pub fn register(&mut self, connector: Arc<dyn SourceConnector>) {
        let meta = connector.metadata();
        self.connectors.insert(meta.id, connector);
    }

    #[allow(dead_code)]
    pub fn get(&self, source_id: &str) -> Option<Arc<dyn SourceConnector>> {
        self.connectors.get(source_id).cloned()
    }

    pub fn list(&self) -> Vec<SourceMetadata> {
        let mut items: Vec<SourceMetadata> =
            self.connectors.values().map(|c| c.metadata()).collect();
        items.sort_by(|a, b| a.id.cmp(&b.id));
        items
    }

    #[allow(dead_code)]
    pub fn resolve_by_url(&self, url: &str) -> Option<(Arc<dyn SourceConnector>, String)> {
        for connector in self.connectors.values() {
            if let Some(id) = connector.extract_id_from_url(url) {
                return Some((connector.clone(), id));
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_block_situations() {
        assert_eq!(
            classify_http_response(429, Some("30"), ""),
            Some(BlockReason::RateLimited {
                retry_after_secs: Some(30)
            })
        );
        assert_eq!(
            classify_http_response(401, None, "Unauthorized"),
            Some(BlockReason::LoginRequired)
        );
        assert_eq!(
            classify_http_response(403, None, "<html>Just a moment... Cloudflare</html>"),
            Some(BlockReason::AntiBotChallenge)
        );
        assert_eq!(classify_http_response(200, None, "{\"data\":[]}"), None);
    }

    #[test]
    fn registry_resolves_mangadex_url() {
        let client = Arc::new(MangaDexClient::new("Mangaba/Test".to_string(), None).unwrap());
        let mut registry = SourceRegistry::new();
        registry.register(Arc::new(MangaDexConnector::new(client)));

        let sources = registry.list();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].id, "mangadex");

        let resolved = registry
            .resolve_by_url("https://mangadex.org/title/a96676e5-8ae2-425e-b549-7f15dd34a6d8/solo");
        assert!(resolved.is_some());
        let (conn, ext_id) = resolved.unwrap();
        assert_eq!(conn.metadata().id, "mangadex");
        assert_eq!(ext_id, "a96676e5-8ae2-425e-b549-7f15dd34a6d8");
    }
}
