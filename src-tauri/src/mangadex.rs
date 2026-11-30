use crate::mangadex_logs;
use crate::models::{Chapter, Manga, MangaFilters, MangaResult, MangaSortOrder, MangaTag};
use crate::profile_models::normalize_reading_status;
use crate::rate_limiter::GlobalRateLimiter;
use crate::secure_store;
use crate::sources::{classify_http_response, BlockReason};
use anyhow::{anyhow, Context, Result};
use chrono::Utc;
use reqwest::Url;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};

#[derive(Clone)]
pub struct MangaDexClient {
    http: reqwest::Client,
    limiter: GlobalRateLimiter,
    api_token: Arc<RwLock<Option<String>>>,
    refresh_lock: Arc<tokio::sync::Mutex<()>>,
    auth_invalid: Arc<AtomicBool>,
    base_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct MangaDexAccountStatus {
    pub configured: bool,
    pub connected: bool,
    pub client_id: Option<String>,
    pub username: Option<String>,
}

#[derive(Debug)]
pub struct MangaDexAccountCredentials {
    pub client_id: String,
    pub client_secret: String,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MangaDexUser {
    pub id: String,
    pub username: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MangaDexGroup {
    pub id: String,
    pub name: String,
    pub website: Option<String>,
}

impl MangaDexClient {
    pub fn new(user_agent: String, api_token: Option<String>) -> Result<Self> {
        Self::with_base_url(
            user_agent,
            api_token,
            "https://api.mangadex.org".to_string(),
        )
    }

    pub(crate) fn with_base_url(
        user_agent: String,
        api_token: Option<String>,
        base_url: String,
    ) -> Result<Self> {
        let builder = reqwest::ClientBuilder::new()
            .use_rustls_tls()
            .user_agent(user_agent)
            .timeout(std::time::Duration::from_secs(15));
        let http = builder.build()?;

        let clean_token = api_token
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());

        Ok(Self {
            http,
            limiter: GlobalRateLimiter::manga_dex_default(),
            api_token: Arc::new(RwLock::new(clean_token)),
            refresh_lock: Arc::new(tokio::sync::Mutex::new(())),
            auth_invalid: Arc::new(AtomicBool::new(false)),
            base_url: base_url.trim_end_matches('/').to_string(),
        })
    }

    pub fn set_api_token(&self, token: Option<String>) {
        let clean = token
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());
        if let Ok(mut lock) = self.api_token.write() {
            *lock = clean;
        }
        self.clear_auth_invalid();
    }

    pub fn clear_auth_invalid(&self) {
        self.auth_invalid.store(false, Ordering::Relaxed);
    }

    pub fn mark_auth_invalid(&self) {
        self.auth_invalid.store(true, Ordering::Relaxed);
    }

    pub fn resolve_tokens(&self) -> (Option<String>, Option<String>) {
        let oauth_token = secure_store::get("mangadex_access_token")
            .ok()
            .flatten()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());
        let legacy_token = self
            .api_token
            .read()
            .ok()
            .and_then(|t| t.clone())
            .or_else(|| secure_store::get_mangadex_api_token().ok().flatten())
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());
        (oauth_token, legacy_token)
    }

    pub fn has_active_auth(&self) -> bool {
        if self.auth_invalid.load(Ordering::Relaxed) {
            return false;
        }
        let (oauth, legacy) = self.resolve_tokens();
        if oauth.is_some() || legacy.is_some() {
            return true;
        }
        has_refresh_credentials()
    }

    pub async fn search_manga(
        &self,
        query: &str,
        filters: &MangaFilters,
        offset: u32,
        limit: u32,
        order: Option<MangaSortOrder>,
    ) -> Result<Vec<MangaResult>> {
        let url = build_search_manga_url(&self.base_url, query, filters, offset, limit, order)?;
        let value = self.get_json(url).await?;
        let mut manga = value["data"]
            .as_array()
            .map(|items| items.iter().filter_map(parse_manga).collect::<Vec<_>>())
            .unwrap_or_default();
        self.hydrate_search_covers(&mut manga).await?;
        Ok(manga.into_iter().map(MangaResult::from).collect())
    }

    pub async fn get_manga_tags(&self) -> Result<Vec<MangaTag>> {
        let url = Url::parse(&format!("{}/manga/tag", self.base_url))?;
        let value = self.get_json(url).await?;
        Ok(parse_manga_tags(&value))
    }

    pub async fn credits(&self, manga_id: &str) -> Result<Vec<(String, String, String)>> {
        let mut url = Url::parse(&format!("{}/manga/{manga_id}", self.base_url))?;
        url.query_pairs_mut()
            .append_pair("includes[]", "author")
            .append_pair("includes[]", "artist");
        let json = self.get_json(url).await?;
        Ok(json["data"]["relationships"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                let role = r["type"].as_str()?;
                if !matches!(role, "author" | "artist") {
                    return None;
                }
                Some((
                    r["id"].as_str()?.into(),
                    r["attributes"]["name"].as_str()?.into(),
                    role.into(),
                ))
            })
            .collect())
    }

    pub async fn get_manga(&self, manga_id: &str) -> Result<Manga> {
        let mut url = Url::parse(&format!("https://api.mangadex.org/manga/{manga_id}"))?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("includes[]", "cover_art");
            query.append_pair("includes[]", "author");
            query.append_pair("includes[]", "artist");
        }
        let value = self.get_json(url).await?;
        let mut manga = parse_manga(&value["data"]).ok_or_else(|| anyhow!("manga not found"))?;
        self.hydrate_cover(&mut manga).await?;
        Ok(manga)
    }

    pub async fn chapter_languages(&self, manga_id: &str) -> Result<Vec<String>> {
        let url = Url::parse(&format!("{}/manga/{manga_id}", self.base_url))?;
        let response = self.get_json(url).await?;
        let languages = response["data"]["attributes"]["availableTranslatedLanguages"]
            .as_array()
            .context("MangaDex: idiomas indisponíveis")?;
        Ok(languages
            .iter()
            .filter_map(|value| value.as_str())
            .filter(|lang| !lang.is_empty())
            .map(str::to_owned)
            .collect())
    }

    pub async fn get_chapters(
        &self,
        manga_id: &str,
        language: &str,
        ratings: &[String],
    ) -> Result<Vec<Chapter>> {
        let mut url = Url::parse(&format!("{}/manga/{manga_id}/feed", self.base_url))?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("translatedLanguage[]", language);
            query.append_pair("order[chapter]", "asc");
            query.append_pair("limit", "500");
            query.append_pair("includes[]", "scanlation_group");
            for rating in ratings {
                query.append_pair("contentRating[]", rating);
            }
        }
        let mut chapters = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut offset = 0;
        loop {
            let mut page = url.clone();
            page.query_pairs_mut()
                .append_pair("offset", &offset.to_string());
            let value = self.get_json(page).await?;
            match append_chapter_page(&value, manga_id, offset, &mut seen, &mut chapters)? {
                Some(next) => offset = next,
                None => break,
            }
        }
        Ok(chapters)
    }

    pub async fn get_chapter_pages(&self, chapter_id: &str) -> Result<Vec<String>> {
        let url = Url::parse(&format!(
            "https://api.mangadex.org/at-home/server/{chapter_id}?forcePort443=true"
        ))?;
        let value = self.get_json(url).await?;
        let base_url = value["baseUrl"]
            .as_str()
            .context("at-home response missing baseUrl")?;
        let chapter = &value["chapter"];
        let hash = chapter["hash"]
            .as_str()
            .context("at-home response missing hash")?;
        let data = chapter["data"]
            .as_array()
            .context("at-home response missing pages")?;
        Ok(data
            .iter()
            .filter_map(|item| item.as_str())
            .map(|filename| format!("{base_url}/data/{hash}/{filename}"))
            .collect())
    }

    pub fn page_location(url: &str) -> Result<(Url, String)> {
        let url = Url::parse(url)?;
        let host = url.host_str().unwrap_or_default();
        anyhow::ensure!(
            url.scheme() == "https"
                && url.port_or_known_default() == Some(443)
                && url.username().is_empty()
                && url.password().is_none()
                && (host.ends_with(".mangadex.network") || host == "uploads.mangadex.org")
                && url
                    .path_segments()
                    .is_some_and(|mut parts| parts.any(|p| p == "data" || p == "data-saver")),
            "Endereço de página MangaDex inválido"
        );
        let parts: Vec<_> = url
            .path_segments()
            .into_iter()
            .flatten()
            .rev()
            .take(3)
            .collect();
        anyhow::ensure!(
            parts.len() == 3
                && matches!(parts[2], "data" | "data-saver")
                && !parts[1].is_empty()
                && !parts[0].is_empty(),
            "Página MangaDex sem identificação"
        );
        let key = format!("page:{}/{}/{}", parts[2], parts[1], parts[0]);
        Ok((url, key))
    }

    pub async fn download_page(&self, url: Url) -> Result<Vec<u8>> {
        static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
        let _permit = SLOTS.acquire().await?;
        let response = mangadex_logs::send("Baixar página", self.http.get(url)).await?;
        anyhow::ensure!(
            response.status().is_success(),
            "MangaDex: HTTP {}",
            response.status()
        );
        Ok(response.bytes().await?.to_vec())
    }

    pub async fn download_cover(&self, manga_id: &str, filename: &str) -> Result<Vec<u8>> {
        let url = Url::parse(&format!(
            "https://uploads.mangadex.org/covers/{manga_id}/{filename}"
        ))?;
        self.limiter.wait().await;
        let response = mangadex_logs::send("Baixar capa", self.http.get(url)).await?;
        if !response.status().is_success() {
            return Err(anyhow!("MangaDex cover CDN returned {}", response.status()));
        }
        Ok(response.bytes().await?.to_vec())
    }

    async fn hydrate_search_covers(&self, manga: &mut [Manga]) -> Result<()> {
        let cover_ids = manga
            .iter()
            .filter_map(|item| item.cover_art_id.clone())
            .collect::<Vec<_>>();
        if cover_ids.is_empty() {
            return Ok(());
        }

        let filenames = self.get_cover_file_names(&cover_ids).await?;
        for item in manga {
            if let Some(cover_id) = item.cover_art_id.as_deref() {
                if let Some(filename) = filenames.get(cover_id) {
                    item.cover_filename = Some(filename.clone());
                    item.cover_url = Some(cover_image_url(&item.id, filename));
                }
            }
        }
        Ok(())
    }

    async fn hydrate_cover(&self, manga: &mut Manga) -> Result<()> {
        let Some(cover_id) = manga.cover_art_id.clone() else {
            return Ok(());
        };
        if let Some(filename) = self.get_cover_file_name(&cover_id).await? {
            manga.cover_filename = Some(filename.clone());
            manga.cover_url = Some(cover_image_url(&manga.id, &filename));
        }
        Ok(())
    }

    async fn get_cover_file_names(&self, cover_ids: &[String]) -> Result<HashMap<String, String>> {
        let mut url = Url::parse("https://api.mangadex.org/cover")?;
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("limit", &cover_ids.len().min(100).to_string());
            for cover_id in cover_ids.iter().take(100) {
                query.append_pair("ids[]", cover_id);
            }
        }
        let value = self.get_json(url).await?;
        Ok(value["data"]
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| {
                        Some((
                            item["id"].as_str()?.to_string(),
                            item["attributes"]["fileName"].as_str()?.to_string(),
                        ))
                    })
                    .collect::<HashMap<_, _>>()
            })
            .unwrap_or_default())
    }

    async fn get_cover_file_name(&self, cover_id: &str) -> Result<Option<String>> {
        let url = Url::parse(&format!("https://api.mangadex.org/cover/{cover_id}"))?;
        let value = self.get_json(url).await?;
        Ok(value["data"]["attributes"]["fileName"]
            .as_str()
            .map(ToString::to_string))
    }

    pub async fn get_current_user(&self) -> Result<MangaDexUser> {
        let url = Url::parse(&format!("{}/user/me", self.base_url))?;
        let value = self.get_json_authed(url).await?;
        parse_user_me(&value).ok_or_else(|| anyhow!("MangaDex /user/me response was invalid"))
    }

    pub async fn get_manga_statuses(&self) -> Result<HashMap<String, String>> {
        let url = Url::parse(&format!("{}/manga/status", self.base_url))?;
        let value = self.get_json_authed(url).await?;
        Ok(parse_manga_statuses(&value))
    }

    pub async fn get_followed_manga_list(&self) -> Result<Vec<Manga>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;
        loop {
            let mut url = Url::parse(&format!("{}/user/follows/manga", self.base_url))?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("limit", &limit.to_string());
                q.append_pair("offset", &offset.to_string());
                q.append_pair("includes[]", "cover_art");
                q.append_pair("includes[]", "author");
                q.append_pair("includes[]", "artist");
            }
            let value = self.get_json_authed(url).await?;
            let batch = value["data"]
                .as_array()
                .map(|items| items.iter().filter_map(parse_manga).collect::<Vec<_>>())
                .unwrap_or_default();
            let batch_len = batch.len();
            let total = value["total"].as_u64().unwrap_or(0) as usize;
            all.extend(batch);
            match next_pagination_offset(offset, batch_len, total) {
                Some(next) => offset = next,
                None => break,
            }
        }
        Ok(all)
    }

    pub async fn get_followed_groups(&self) -> Result<Vec<MangaDexGroup>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;
        loop {
            let mut url = Url::parse(&format!("{}/user/follows/group", self.base_url))?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("limit", &limit.to_string());
                q.append_pair("offset", &offset.to_string());
            }
            let value = self.get_json_authed(url).await?;
            let batch = parse_followed_groups(&value);
            let batch_len = batch.len();
            let total = value["total"].as_u64().unwrap_or(0) as usize;
            all.extend(batch);
            match next_pagination_offset(offset, batch_len, total) {
                Some(next) => offset = next,
                None => break,
            }
        }
        Ok(all)
    }

    pub async fn get_manga_batch(&self, ids: &[String]) -> Result<Vec<Manga>> {
        let mut all = Vec::new();
        for chunk in ids.chunks(100) {
            if chunk.is_empty() {
                continue;
            }
            let mut url = Url::parse(&format!("{}/manga", self.base_url))?;
            {
                let mut q = url.query_pairs_mut();
                q.append_pair("limit", &chunk.len().to_string());
                for id in chunk {
                    q.append_pair("ids[]", id);
                }
                q.append_pair("includes[]", "cover_art");
                q.append_pair("includes[]", "author");
                q.append_pair("includes[]", "artist");
            }
            let value = self.get_json(url).await?;
            if let Some(items) = value["data"].as_array() {
                all.extend(items.iter().filter_map(parse_manga));
            }
        }
        Ok(all)
    }

    pub async fn get_user_ratings(&self, manga_ids: &[String]) -> Result<HashMap<String, f64>> {
        let mut all = HashMap::new();
        for chunk in manga_ids.chunks(50) {
            if chunk.is_empty() {
                continue;
            }
            let mut url = Url::parse(&format!("{}/rating", self.base_url))?;
            {
                let mut q = url.query_pairs_mut();
                for id in chunk {
                    q.append_pair("manga[]", id);
                }
            }
            let value = self.get_json_authed(url).await?;
            all.extend(parse_user_ratings(&value));
        }
        Ok(all)
    }

    async fn refresh_oauth_token_with_lock(&self, expected_old_token: Option<&str>) -> Result<()> {
        let _refresh_guard = self.refresh_lock.lock().await;
        let latest_token = secure_store::get("mangadex_access_token")
            .ok()
            .flatten()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());
        if latest_token.as_deref() != expected_old_token && latest_token.is_some() {
            return Ok(());
        }
        match refresh_stored_mangadex_token(&self.http, &self.limiter).await {
            Ok(refreshed) => {
                secure_store::set("mangadex_access_token", &refreshed.access_token)?;
                if let Some(refresh_token) = refreshed.refresh_token.as_deref() {
                    secure_store::set("mangadex_refresh_token", refresh_token)?;
                }
                self.clear_auth_invalid();
                Ok(())
            }
            Err(TokenRefreshError::InvalidGrant) => {
                let _ = secure_store::delete("mangadex_access_token");
                let _ = secure_store::delete("mangadex_refresh_token");
                self.mark_auth_invalid();
                Err(anyhow!("mangadex_token_expired"))
            }
            Err(TokenRefreshError::Other(err)) => Err(err),
        }
    }

    async fn get_json_authed(&self, url: Url) -> Result<Value> {
        if !self.has_active_auth() {
            mangadex_logs::record(
                mangadex_logs::api_operation(&url),
                "Sem autenticação ativa".into(),
            );
            return Err(anyhow!("mangadex_not_authenticated"));
        }
        let (oauth_token, legacy_token) = self.resolve_tokens();
        if oauth_token.is_none() && legacy_token.is_none() && has_refresh_credentials() {
            self.refresh_oauth_token_with_lock(None).await?;
        }
        self.get_json(url).await
    }

    async fn get_json(&self, url: Url) -> Result<Value> {
        const MAX_ATTEMPTS: usize = 3;
        let mut refreshed_this_call = false;

        for attempt in 0..MAX_ATTEMPTS {
            self.limiter.wait().await;
            let (oauth_token, legacy_token) = self.resolve_tokens();
            let using_oauth = legacy_token.is_none() && oauth_token.is_some();
            let token = legacy_token.or_else(|| oauth_token.clone());
            let response = self.request_json(&url, token.as_deref()).await?;
            let status = response.status();
            if status.is_success() {
                if token.is_some() {
                    self.clear_auth_invalid();
                }
                return response
                    .json::<Value>()
                    .await
                    .context("failed to decode MangaDex response");
            }

            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let body = response.text().await.unwrap_or_default();

            match decide_http_retry(
                status.as_u16(),
                retry_after.as_deref(),
                &body,
                attempt,
                MAX_ATTEMPTS,
                using_oauth,
                refreshed_this_call,
                token.is_some(),
                has_refresh_credentials(),
            ) {
                RetryDecision::RefreshOAuthToken => {
                    self.refresh_oauth_token_with_lock(oauth_token.as_deref())
                        .await?;
                    refreshed_this_call = true;
                    continue;
                }
                RetryDecision::SleepAndRetry(delay) => {
                    tokio::time::sleep(delay).await;
                    continue;
                }
                RetryDecision::FailAndInvalidateAuth(msg) => {
                    self.mark_auth_invalid();
                    return Err(anyhow!(msg));
                }
                RetryDecision::Fail(msg) => {
                    return Err(anyhow!(msg));
                }
            }
        }

        Err(anyhow!("MangaDex request failed after retries"))
    }

    async fn request_json(
        &self,
        url: &Url,
        access_token: Option<&str>,
    ) -> Result<reqwest::Response> {
        let mut request = self.http.get(url.clone());
        if let Some(token) = access_token {
            request = request.bearer_auth(token);
        }
        mangadex_logs::send(mangadex_logs::api_operation(url), request)
            .await
            .context("MangaDex network request failed")
    }
}

pub fn has_refresh_credentials() -> bool {
    secure_store::get("mangadex_refresh_token")
        .ok()
        .flatten()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
        && secure_store::get("mangadex_client_id")
            .ok()
            .flatten()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
        && secure_store::get("mangadex_client_secret")
            .ok()
            .flatten()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
}

#[derive(Debug, serde::Deserialize)]
struct MangaDexTokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
}

enum TokenRefreshError {
    InvalidGrant,
    Other(anyhow::Error),
}

async fn refresh_stored_mangadex_token(
    http: &reqwest::Client,
    limiter: &GlobalRateLimiter,
) -> std::result::Result<MangaDexTokenResponse, TokenRefreshError> {
    let client_id = secure_store::get("mangadex_client_id")
        .map_err(TokenRefreshError::Other)?
        .ok_or_else(|| TokenRefreshError::Other(anyhow!("MangaDex account is not configured")))?;
    let client_secret = secure_store::get("mangadex_client_secret")
        .map_err(TokenRefreshError::Other)?
        .ok_or_else(|| TokenRefreshError::Other(anyhow!("MangaDex account is not configured")))?;
    let refresh_token = secure_store::get("mangadex_refresh_token")
        .map_err(TokenRefreshError::Other)?
        .ok_or_else(|| {
            TokenRefreshError::Other(anyhow!("MangaDex refresh token is unavailable"))
        })?;
    limiter.wait().await;
    let response = mangadex_logs::send(
        "Renovar token OAuth",
        http.post("https://auth.mangadex.org/realms/mangadex/protocol/openid-connect/token")
            .form(&[
                ("grant_type", "refresh_token"),
                ("refresh_token", refresh_token.as_str()),
                ("client_id", client_id.as_str()),
                ("client_secret", client_secret.as_str()),
            ]),
    )
    .await
    .context("MangaDex token refresh network request failed")
    .map_err(TokenRefreshError::Other)?;
    let status = response.status();
    if status == reqwest::StatusCode::BAD_REQUEST
        || status == reqwest::StatusCode::UNAUTHORIZED
        || status == reqwest::StatusCode::FORBIDDEN
    {
        return Err(TokenRefreshError::InvalidGrant);
    }
    if !status.is_success() {
        return Err(TokenRefreshError::Other(anyhow!(
            "MangaDex token refresh returned {status}"
        )));
    }
    response
        .json::<MangaDexTokenResponse>()
        .await
        .context("MangaDex token refresh response was invalid")
        .map_err(TokenRefreshError::Other)
}

pub fn manga_dex_account_status() -> Result<MangaDexAccountStatus> {
    let client_id = secure_store::get("mangadex_client_id")?;
    let username = secure_store::get("mangadex_username")?;
    let has_secret = secure_store::get("mangadex_client_secret")?.is_some();
    let has_password = secure_store::get("mangadex_password")?.is_some();
    let connected = secure_store::get("mangadex_access_token")?
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false);
    let configured = client_id.is_some() && has_secret && username.is_some() && has_password;
    Ok(MangaDexAccountStatus {
        configured,
        connected,
        client_id,
        username,
    })
}

pub fn save_manga_dex_account(credentials: MangaDexAccountCredentials) -> Result<()> {
    if credentials.client_id.trim().is_empty()
        || credentials.client_secret.trim().is_empty()
        || credentials.username.trim().is_empty()
        || credentials.password.is_empty()
    {
        return Err(anyhow!("not_configured"));
    }
    secure_store::set("mangadex_client_id", credentials.client_id.trim())?;
    secure_store::set("mangadex_client_secret", credentials.client_secret.trim())?;
    secure_store::set("mangadex_username", credentials.username.trim())?;
    secure_store::set("mangadex_password", &credentials.password)?;
    secure_store::delete("mangadex_access_token")?;
    secure_store::delete("mangadex_refresh_token")?;
    Ok(())
}

pub async fn test_manga_dex_connection_with_client(
    client: &MangaDexClient,
) -> Result<MangaDexAccountStatus, String> {
    let client_id = secure_store::get("mangadex_client_id")
        .map_err(|_| "storage_error".to_string())?
        .ok_or_else(|| "not_configured".to_string())?;
    let client_secret = secure_store::get("mangadex_client_secret")
        .map_err(|_| "storage_error".to_string())?
        .ok_or_else(|| "not_configured".to_string())?;
    let username = secure_store::get("mangadex_username")
        .map_err(|_| "storage_error".to_string())?
        .ok_or_else(|| "not_configured".to_string())?;
    let password = secure_store::get("mangadex_password")
        .map_err(|_| "storage_error".to_string())?
        .ok_or_else(|| "not_configured".to_string())?;

    client.limiter.wait().await;
    let response = mangadex_logs::send(
        "Autenticar conta OAuth",
        client
            .http
            .post("https://auth.mangadex.org/realms/mangadex/protocol/openid-connect/token")
            .form(&[
                ("grant_type", "password"),
                ("username", username.as_str()),
                ("password", password.as_str()),
                ("client_id", client_id.as_str()),
                ("client_secret", client_secret.as_str()),
            ]),
    )
    .await
    .map_err(|error| {
        if error.is_timeout() || error.is_connect() {
            "network"
        } else {
            "auth_error"
        }
        .to_string()
    })?;
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("rate_limited".to_string());
    }
    if response.status() == reqwest::StatusCode::UNAUTHORIZED
        || response.status() == reqwest::StatusCode::BAD_REQUEST
    {
        return Err("invalid_credentials".to_string());
    }
    if !response.status().is_success() {
        return Err("auth_error".to_string());
    }
    let tokens = response
        .json::<MangaDexTokenResponse>()
        .await
        .map_err(|_| "auth_error".to_string())?;

    client.limiter.wait().await;
    let user_response = mangadex_logs::send(
        "Verificar conta OAuth",
        client
            .http
            .get(format!("{}/user/me", client.base_url))
            .bearer_auth(&tokens.access_token),
    )
    .await
    .map_err(|error| {
        if error.is_timeout() || error.is_connect() {
            "network"
        } else {
            "auth_error"
        }
        .to_string()
    })?;
    if user_response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("rate_limited".to_string());
    }
    if user_response.status() == reqwest::StatusCode::UNAUTHORIZED {
        return Err("invalid_credentials".to_string());
    }
    if !user_response.status().is_success() {
        return Err("auth_error".to_string());
    }
    let user_value = user_response
        .json::<Value>()
        .await
        .map_err(|_| "auth_error".to_string())?;
    let returned_username = user_value["data"]["attributes"]["username"]
        .as_str()
        .ok_or_else(|| "auth_error".to_string())?
        .to_string();
    secure_store::set("mangadex_access_token", &tokens.access_token)
        .map_err(|_| "storage_error".to_string())?;
    if let Some(refresh_token) = tokens.refresh_token.as_deref() {
        secure_store::set("mangadex_refresh_token", refresh_token)
            .map_err(|_| "storage_error".to_string())?;
    }
    secure_store::set("mangadex_username", &returned_username)
        .map_err(|_| "storage_error".to_string())?;
    client.clear_auth_invalid();
    Ok(MangaDexAccountStatus {
        configured: true,
        connected: true,
        client_id: Some(client_id),
        username: Some(returned_username),
    })
}

pub fn disconnect_manga_dex() -> Result<()> {
    for key in [
        "mangadex_client_id",
        "mangadex_client_secret",
        "mangadex_username",
        "mangadex_password",
        "mangadex_access_token",
        "mangadex_refresh_token",
        "api_token",
    ] {
        secure_store::delete(key)?;
    }
    Ok(())
}

fn parse_manga(item: &Value) -> Option<Manga> {
    let id = item["id"].as_str()?.to_string();
    let attributes = &item["attributes"];
    let title = localized_text(&attributes["title"]).unwrap_or_else(|| id.clone());
    let description = localized_text(&attributes["description"]);
    let relationships = item["relationships"].as_array();
    let author = relationship_names(relationships, "author")
        .or_else(|| relationship_names(relationships, "artist"));
    let cover_art_id = relationship_id(relationships, "cover_art");
    let cover_filename = relationship_attribute(relationships, "cover_art", "fileName");
    let cover_url = cover_filename
        .as_ref()
        .map(|filename| cover_image_url(&id, filename));
    let created_at = attributes["createdAt"]
        .as_str()
        .map(ToString::to_string)
        .unwrap_or_else(|| Utc::now().to_rfc3339());
    let updated_at = attributes["updatedAt"]
        .as_str()
        .map(ToString::to_string)
        .unwrap_or_else(|| Utc::now().to_rfc3339());

    Some(Manga {
        id,
        title,
        description,
        author,
        cover_art_id,
        cover_filename,
        cover_url,
        status: attributes["status"]
            .as_str()
            .unwrap_or("unknown")
            .to_string(),
        original_language: attributes["originalLanguage"]
            .as_str()
            .map(ToString::to_string),
        followed: false,
        created_at,
        updated_at,
        mal_id: attributes["links"]["mal"]
            .as_str()
            .and_then(|id| id.parse::<i64>().ok())
            .filter(|id| *id > 0),
        mal_score: None,
        mal_status: None,
        tags: attributes["tags"]
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter_map(|t| {
                        t["attributes"]["name"]["en"]
                            .as_str()
                            .map(ToString::to_string)
                    })
                    .collect()
            })
            .unwrap_or_default(),
    })
}

impl From<Manga> for MangaResult {
    fn from(manga: Manga) -> Self {
        Self {
            id: manga.id,
            title: manga.title,
            description: manga.description,
            author: manga.author,
            cover_art_id: manga.cover_art_id,
            cover_filename: manga.cover_filename,
            cover_url: manga.cover_url,
            status: manga.status,
            original_language: manga.original_language,
            followed: manga.followed,
            tags: manga.tags,
        }
    }
}

pub(crate) fn build_search_manga_url(
    base_url: &str,
    query: &str,
    filters: &MangaFilters,
    offset: u32,
    limit: u32,
    order: Option<MangaSortOrder>,
) -> Result<Url> {
    let mut url = Url::parse(&format!("{}/manga", base_url.trim_end_matches('/')))?;
    {
        let mut query_pairs = url.query_pairs_mut();
        if !query.is_empty() {
            query_pairs.append_pair("title", query);
        }
        if let Some(id) = &filters.author_id {
            query_pairs.append_pair("authors[]", id);
        }
        if let Some(id) = &filters.artist_id {
            query_pairs.append_pair("artists[]", id);
        }
        query_pairs.append_pair("offset", &offset.to_string());
        query_pairs.append_pair("limit", &limit.min(100).to_string());
        query_pairs.append_pair("includes[]", "cover_art");
        query_pairs.append_pair("includes[]", "author");
        query_pairs.append_pair("includes[]", "artist");
        if let Some(order) = order {
            query_pairs.append_pair(
                &format!("order[{}]", order.field.as_query_key()),
                order.direction.as_query_value(),
            );
        } else {
            query_pairs.append_pair("order[relevance]", "desc");
        }
        if let Some(language) = filters
            .original_language
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            query_pairs.append_pair("originalLanguage[]", language);
        }
        if let Some(status) = filters
            .status
            .as_deref()
            .filter(|value| *value != "any" && !value.is_empty())
        {
            query_pairs.append_pair("status[]", status);
        }
        if let Some(translated) = filters
            .available_translated_language
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            query_pairs.append_pair("availableTranslatedLanguage[]", translated);
        }
        for rating in &filters.content_ratings {
            query_pairs.append_pair("contentRating[]", rating);
        }
        for tag in &filters.included_tags {
            query_pairs.append_pair("includedTags[]", tag);
        }
    }
    Ok(url)
}

pub(crate) fn parse_manga_tags(value: &Value) -> Vec<MangaTag> {
    value["data"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let id = item["id"].as_str()?.trim().to_string();
                    if id.is_empty() {
                        return None;
                    }
                    let attributes = &item["attributes"];
                    let name_en = attributes["name"]["en"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string)
                        .or_else(|| localized_text(&attributes["name"]))?;
                    let group = attributes["group"]
                        .as_str()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    Some(MangaTag { id, name_en, group })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn append_chapter_page(
    value: &Value,
    manga_id: &str,
    offset: usize,
    seen: &mut std::collections::HashSet<String>,
    chapters: &mut Vec<Chapter>,
) -> Result<Option<usize>> {
    let items = value["data"]
        .as_array()
        .context("Invalid MangaDex chapter feed")?;
    let total = value["total"]
        .as_u64()
        .context("Missing chapter feed total")? as usize;
    if value["offset"].as_u64() != Some(offset as u64) || (items.is_empty() && offset < total) {
        return Err(anyhow!("Incomplete MangaDex chapter feed"));
    }
    for item in items {
        let chapter = parse_chapter(item, manga_id).context("Invalid MangaDex chapter")?;
        if seen.insert(chapter.id.clone()) {
            chapters.push(chapter);
        }
    }
    Ok(next_pagination_offset(offset, items.len(), total))
}

fn parse_chapter(item: &Value, fallback_manga_id: &str) -> Option<Chapter> {
    let attributes = &item["attributes"];
    let manga_id = item["relationships"]
        .as_array()
        .and_then(|relationships| {
            relationships.iter().find_map(|relationship| {
                if relationship["type"].as_str()? == "manga" {
                    relationship["id"].as_str().map(ToString::to_string)
                } else {
                    None
                }
            })
        })
        .unwrap_or_else(|| fallback_manga_id.to_string());

    Some(Chapter {
        id: item["id"].as_str()?.to_string(),
        manga_id,
        volume: attributes["volume"].as_str().map(ToString::to_string),
        chapter: attributes["chapter"].as_str().map(ToString::to_string),
        title: attributes["title"].as_str().map(ToString::to_string),
        translated_language: attributes["translatedLanguage"]
            .as_str()
            .unwrap_or("pt-br")
            .to_string(),
        scanlator_group: relationship_names(item["relationships"].as_array(), "scanlation_group"),
        external_url: attributes["externalUrl"].as_str().map(ToString::to_string),
        publish_at: attributes["publishAt"].as_str().map(ToString::to_string),
        readable_at: attributes["readableAt"].as_str().map(ToString::to_string),
        pages: attributes["pages"].as_i64(),
        read: false,
        is_new: false,
        bookmarked: false,
        page_offset: 0,
    })
}

fn localized_text(value: &Value) -> Option<String> {
    ["pt-br", "en", "ja-ro", "ja"]
        .iter()
        .find_map(|key| value[*key].as_str().map(ToString::to_string))
        .or_else(|| {
            value
                .as_object()?
                .values()
                .find_map(|entry| entry.as_str().map(ToString::to_string))
        })
}

fn relationship_id(relationships: Option<&Vec<Value>>, relationship_type: &str) -> Option<String> {
    relationships?.iter().find_map(|relationship| {
        if relationship["type"].as_str()? == relationship_type {
            relationship["id"].as_str().map(ToString::to_string)
        } else {
            None
        }
    })
}

fn relationship_attribute(
    relationships: Option<&Vec<Value>>,
    relationship_type: &str,
    attribute: &str,
) -> Option<String> {
    relationships?.iter().find_map(|relationship| {
        if relationship["type"].as_str()? == relationship_type {
            relationship["attributes"][attribute]
                .as_str()
                .map(ToString::to_string)
        } else {
            None
        }
    })
}

fn relationship_names(
    relationships: Option<&Vec<Value>>,
    relationship_type: &str,
) -> Option<String> {
    let names = relationships?
        .iter()
        .filter_map(|relationship| {
            if relationship["type"].as_str()? == relationship_type {
                relationship["attributes"]["name"]
                    .as_str()
                    .map(ToString::to_string)
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    if names.is_empty() {
        None
    } else {
        Some(names.join(", "))
    }
}

fn cover_image_url(manga_id: &str, filename: &str) -> String {
    format!("https://uploads.mangadex.org/covers/{manga_id}/{filename}.256.jpg")
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RetryDecision {
    RefreshOAuthToken,
    SleepAndRetry(std::time::Duration),
    FailAndInvalidateAuth(String),
    Fail(String),
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn decide_http_retry(
    status: u16,
    retry_after: Option<&str>,
    body: &str,
    attempt: usize,
    max_attempts: usize,
    has_oauth_token: bool,
    refreshed_this_call: bool,
    had_any_token: bool,
    has_refresh_credentials: bool,
) -> RetryDecision {
    let classified = classify_http_response(status, retry_after, body);

    if status == 401 {
        if (has_oauth_token || (!had_any_token && has_refresh_credentials)) && !refreshed_this_call
        {
            return RetryDecision::RefreshOAuthToken;
        }
        if had_any_token || has_refresh_credentials {
            return RetryDecision::FailAndInvalidateAuth(
                "MangaDex returned 401 Unauthorized".to_string(),
            );
        }
        return RetryDecision::Fail("MangaDex returned 401 Unauthorized".to_string());
    }

    if let Some(BlockReason::RateLimited { retry_after_secs }) = classified {
        if attempt + 1 < max_attempts {
            let wait_secs = retry_after_secs.unwrap_or(2).clamp(1, 15);
            return RetryDecision::SleepAndRetry(std::time::Duration::from_secs(wait_secs));
        }
        return RetryDecision::Fail("MangaDex rate limited (429)".to_string());
    }

    if matches!(status, 502..=504)
        && !matches!(classified, Some(BlockReason::AntiBotChallenge))
        && attempt + 1 < max_attempts
    {
        let backoff_ms = if attempt == 0 { 500 } else { 1500 };
        return RetryDecision::SleepAndRetry(std::time::Duration::from_millis(backoff_ms));
    }

    RetryDecision::Fail(format!("MangaDex returned {status}"))
}

pub(crate) fn next_pagination_offset(
    current_offset: usize,
    batch_len: usize,
    total: usize,
) -> Option<usize> {
    if batch_len == 0 {
        return None;
    }
    let next = current_offset.saturating_add(batch_len);
    if next >= total {
        None
    } else {
        Some(next)
    }
}

pub(crate) fn parse_user_me(value: &Value) -> Option<MangaDexUser> {
    let data = &value["data"];
    let id = data["id"].as_str()?.to_string();
    let username = data["attributes"]["username"].as_str()?.to_string();
    Some(MangaDexUser { id, username })
}

pub(crate) fn parse_manga_statuses(value: &Value) -> HashMap<String, String> {
    let mut out = HashMap::new();
    if let Some(map) = value["statuses"].as_object() {
        for (manga_id, raw_status) in map {
            if let Some(status_str) = raw_status.as_str() {
                if let Some(canonical) = normalize_reading_status(status_str) {
                    out.insert(manga_id.clone(), canonical.to_string());
                }
            }
        }
    }
    out
}

pub(crate) fn parse_followed_groups(value: &Value) -> Vec<MangaDexGroup> {
    value["data"]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let id = item["id"].as_str()?.to_string();
                    let name = item["attributes"]["name"].as_str()?.to_string();
                    let website = item["attributes"]["website"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToString::to_string);
                    Some(MangaDexGroup { id, name, website })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn parse_user_ratings(value: &Value) -> HashMap<String, f64> {
    let mut out = HashMap::new();
    if let Some(map) = value["ratings"].as_object() {
        for (manga_id, entry) in map {
            if let Some(rating) = entry["rating"].as_f64() {
                if rating.is_finite() && (1.0..=10.0).contains(&rating) {
                    out.insert(manga_id.clone(), rating);
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_feed_uses_raw_offsets_and_preserves_alternate_translations() {
        let mut seen = std::collections::HashSet::new();
        let mut chapters = Vec::new();
        for offset in [0, 500, 1000] {
            let rows: Vec<_> = (offset..(offset + 500).min(1103)).map(|i| {
                let id = if i == 500 { 499 } else { i };
                serde_json::json!({"id":id.to_string(),"attributes":{"chapter":if i>=1100 {"1100".into()} else {i.to_string()} }})
            }).collect();
            let page = serde_json::json!({"offset":offset,"total":1103,"data":rows});
            let next = append_chapter_page(&page, "m", offset, &mut seen, &mut chapters).unwrap();
            assert_eq!(
                next,
                if offset < 1000 {
                    Some(offset + 500)
                } else {
                    None
                }
            );
        }
        assert_eq!(chapters.len(), 1102);
        assert_eq!(
            chapters
                .iter()
                .filter(|c| c.chapter.as_deref() == Some("1100"))
                .count(),
            3
        );
        let incomplete = serde_json::json!({"offset":500,"total":1103,"data":[]});
        assert!(append_chapter_page(&incomplete, "m", 500, &mut seen, &mut chapters).is_err());
    }

    #[test]
    fn status_normalization_handles_canonical_and_aliases() {
        assert_eq!(normalize_reading_status("reading"), Some("reading"));
        assert_eq!(
            normalize_reading_status("currently_reading"),
            Some("reading")
        );
        assert_eq!(normalize_reading_status("COMPLETED"), Some("completed"));
        assert_eq!(normalize_reading_status("on-hold"), Some("on_hold"));
        assert_eq!(normalize_reading_status("paused"), Some("on_hold"));
        assert_eq!(normalize_reading_status("dropped"), Some("dropped"));
        assert_eq!(
            normalize_reading_status("plan to read"),
            Some("plan_to_read")
        );
        assert_eq!(normalize_reading_status("re_reading"), Some("re_reading"));
        assert_eq!(normalize_reading_status("rereading"), Some("re_reading"));
        assert_eq!(normalize_reading_status("unknown_status"), None);
    }

    #[test]
    fn parsers_decode_mangadex_profile_sync_payloads() {
        let user_json = serde_json::json!({
            "result": "ok",
            "data": { "id": "u1", "attributes": { "username": "mangaba_reader" } }
        });
        assert_eq!(
            parse_user_me(&user_json),
            Some(MangaDexUser {
                id: "u1".to_string(),
                username: "mangaba_reader".to_string(),
            })
        );

        let status_json = serde_json::json!({
            "result": "ok",
            "statuses": {
                "m1": "reading",
                "m2": "completed",
                "m3": "re-reading",
                "m4": "invalid_ignored"
            }
        });
        let statuses = parse_manga_statuses(&status_json);
        assert_eq!(statuses.len(), 3);
        assert_eq!(statuses.get("m3").map(String::as_str), Some("re_reading"));

        let groups_json = serde_json::json!({
            "result": "ok",
            "data": [
                { "id": "g1", "attributes": { "name": "Scan A", "website": "https://scana.example" } },
                { "id": "g2", "attributes": { "name": "Scan B", "website": "" } }
            ],
            "total": 2
        });
        let groups = parse_followed_groups(&groups_json);
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].website.as_deref(), Some("https://scana.example"));
        assert_eq!(groups[1].website, None);

        let ratings_json = serde_json::json!({
            "result": "ok",
            "ratings": {
                "m1": { "rating": 9, "createdAt": "2026-11-01T00:00:00Z" },
                "m2": { "rating": 99, "createdAt": "2026-11-01T00:00:00Z" }
            }
        });
        let ratings = parse_user_ratings(&ratings_json);
        assert_eq!(ratings.get("m1"), Some(&9.0));
        assert!(!ratings.contains_key("m2"));
    }

    #[test]
    fn retry_decision_handles_401_429_and_5xx_and_pagination_offset() {
        // 429 with Retry-After sleeps and retries
        assert_eq!(
            decide_http_retry(429, Some("4"), "", 0, 3, false, false, true, false),
            RetryDecision::SleepAndRetry(std::time::Duration::from_secs(4))
        );
        // 429 Retry-After clamped to 15s max
        assert_eq!(
            decide_http_retry(429, Some("120"), "", 0, 3, false, false, true, false),
            RetryDecision::SleepAndRetry(std::time::Duration::from_secs(15))
        );
        // 503 retries with 500ms then 1500ms
        assert_eq!(
            decide_http_retry(
                503,
                None,
                "Service Unavailable",
                0,
                3,
                false,
                false,
                true,
                false
            ),
            RetryDecision::SleepAndRetry(std::time::Duration::from_millis(500))
        );
        assert_eq!(
            decide_http_retry(
                503,
                None,
                "Service Unavailable",
                1,
                3,
                false,
                false,
                true,
                false
            ),
            RetryDecision::SleepAndRetry(std::time::Duration::from_millis(1500))
        );
        // 503 Cloudflare challenge is NOT retried blindly
        assert_eq!(
            decide_http_retry(
                503,
                None,
                "Cloudflare Just a moment",
                0,
                3,
                false,
                false,
                true,
                false
            ),
            RetryDecision::Fail("MangaDex returned 503".to_string())
        );
        // 401 with OAuth triggers refresh once, then invalidates
        assert_eq!(
            decide_http_retry(401, None, "", 0, 3, true, false, true, true),
            RetryDecision::RefreshOAuthToken
        );
        assert_eq!(
            decide_http_retry(401, None, "", 1, 3, true, true, true, true),
            RetryDecision::FailAndInvalidateAuth("MangaDex returned 401 Unauthorized".to_string())
        );
        // 401 with missing access_token + present refresh_token triggers refresh, then invalidates
        assert_eq!(
            decide_http_retry(401, None, "", 0, 3, false, false, false, true),
            RetryDecision::RefreshOAuthToken
        );
        assert_eq!(
            decide_http_retry(401, None, "", 1, 3, false, true, false, true),
            RetryDecision::FailAndInvalidateAuth("MangaDex returned 401 Unauthorized".to_string())
        );
        // 401 with static token invalidates immediately
        assert_eq!(
            decide_http_retry(401, None, "", 0, 3, false, false, true, false),
            RetryDecision::FailAndInvalidateAuth("MangaDex returned 401 Unauthorized".to_string())
        );
        // 401 without any token or refresh creds fails without invalidating
        assert_eq!(
            decide_http_retry(401, None, "", 0, 3, false, false, false, false),
            RetryDecision::Fail("MangaDex returned 401 Unauthorized".to_string())
        );

        // Pagination offset calculations
        assert_eq!(next_pagination_offset(0, 100, 250), Some(100));
        assert_eq!(next_pagination_offset(200, 50, 250), None);
        assert_eq!(next_pagination_offset(0, 0, 10), None);
    }

    #[test]
    fn auth_state_tracking_and_unauthenticated_guard() {
        let client = MangaDexClient::with_base_url(
            "Mangaba-Test/1.0".to_string(),
            Some("  valid-token  ".to_string()),
            "https://api.mangadex.org".to_string(),
        )
        .unwrap();
        assert!(client.has_active_auth());
        client.mark_auth_invalid();
        assert!(!client.has_active_auth());
        client.set_api_token(Some("new-token".to_string()));
        assert!(client.has_active_auth());
        // Clearing in-memory api_token transitions active auth off (assuming no keyring/env creds)
        client.set_api_token(None);
        if !has_refresh_credentials()
            && secure_store::get_mangadex_api_token()
                .ok()
                .flatten()
                .is_none()
        {
            assert!(!client.has_active_auth());
        }

        // Unauthenticated client fails fast without network I/O
        let unauth = MangaDexClient::with_base_url(
            "Mangaba-Test/1.0".to_string(),
            None,
            "https://api.mangadex.org".to_string(),
        )
        .unwrap();
        unauth.mark_auth_invalid();
        let res = tauri::async_runtime::block_on(unauth.get_current_user());
        assert!(res.is_err());
        assert!(res
            .unwrap_err()
            .to_string()
            .contains("mangadex_not_authenticated"));
    }

    #[test]
    fn search_url_defaults_to_relevance_when_order_omitted() {
        let filters = MangaFilters {
            author_id: None,
            artist_id: None,
            original_language: None,
            status: Some("any".to_string()),
            content_ratings: vec!["safe".to_string(), "suggestive".to_string()],
            available_translated_language: Some("pt-br".to_string()),
            included_tags: vec![],
        };
        let url =
            build_search_manga_url("https://api.mangadex.org", "berserk", &filters, 0, 20, None)
                .unwrap();
        let pairs: Vec<(String, String)> = url
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        assert!(pairs.contains(&("title".to_string(), "berserk".to_string())));
        assert!(pairs.contains(&("order[relevance]".to_string(), "desc".to_string())));
        assert!(pairs.contains(&(
            "availableTranslatedLanguage[]".to_string(),
            "pt-br".to_string()
        )));
        assert!(pairs.contains(&("contentRating[]".to_string(), "safe".to_string())));
        assert!(pairs.contains(&("contentRating[]".to_string(), "suggestive".to_string())));
    }

    #[test]
    fn search_url_encodes_discover_tabs_language_and_content_ratings() {
        use crate::models::{MangaSortField, SortDirection};

        let filters = MangaFilters {
            author_id: None,
            artist_id: None,
            original_language: None,
            status: None,
            content_ratings: vec!["safe".to_string(), "suggestive".to_string()],
            available_translated_language: Some("pt-br".to_string()),
            included_tags: vec!["cdc58593-87dd-415e-bbc0-2ec27bf404cc".to_string()],
        };

        let cases = [
            (
                MangaSortField::FollowedCount,
                SortDirection::Desc,
                "order[followedCount]",
            ),
            (
                MangaSortField::CreatedAt,
                SortDirection::Desc,
                "order[createdAt]",
            ),
            (
                MangaSortField::LatestUploadedChapter,
                SortDirection::Desc,
                "order[latestUploadedChapter]",
            ),
        ];

        for (field, direction, expected_key) in cases {
            let url = build_search_manga_url(
                "https://api.mangadex.org",
                "",
                &filters,
                24,
                24,
                Some(MangaSortOrder { field, direction }),
            )
            .unwrap();
            let pairs: Vec<(String, String)> = url
                .query_pairs()
                .map(|(k, v)| (k.into_owned(), v.into_owned()))
                .collect();
            assert!(!pairs.iter().any(|(k, _)| k == "title"));
            assert!(!pairs.iter().any(|(k, _)| k == "order[relevance]"));
            assert!(pairs.contains(&(expected_key.to_string(), "desc".to_string())));
            assert!(pairs.contains(&(
                "availableTranslatedLanguage[]".to_string(),
                "pt-br".to_string()
            )));
            assert!(pairs.contains(&("contentRating[]".to_string(), "safe".to_string())));
            assert!(pairs.contains(&("contentRating[]".to_string(), "suggestive".to_string())));
            assert!(pairs.contains(&(
                "includedTags[]".to_string(),
                "cdc58593-87dd-415e-bbc0-2ec27bf404cc".to_string()
            )));
        }
    }

    #[test]
    fn parse_manga_tags_extracts_id_english_name_and_group() {
        let payload = serde_json::json!({
            "result": "ok",
            "data": [
                {
                    "id": "cdc58593-87dd-415e-bbc0-2ec27bf404cc",
                    "type": "tag",
                    "attributes": {
                        "name": { "en": "Fantasy" },
                        "group": "genre",
                        "version": 1
                    }
                },
                {
                    "id": "b13b2a48-c720-44a9-9c77-39c9979373fb",
                    "type": "tag",
                    "attributes": {
                        "name": { "en": "Doujinshi" },
                        "group": "format",
                        "version": 1
                    }
                }
            ]
        });
        let tags = parse_manga_tags(&payload);
        assert_eq!(tags.len(), 2);
        assert_eq!(tags[0].id, "cdc58593-87dd-415e-bbc0-2ec27bf404cc");
        assert_eq!(tags[0].name_en, "Fantasy");
        assert_eq!(tags[0].group, "genre");
        assert_eq!(tags[1].group, "format");
    }
}
