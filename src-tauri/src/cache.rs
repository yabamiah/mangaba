use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct ApiCache {
    db: sled::Db,
    page_locks: std::sync::Arc<[tokio::sync::Mutex<()>; 64]>,
}

#[derive(Serialize, Deserialize)]
struct CacheEnvelope {
    expires_at: u64,
    body: String,
}

impl ApiCache {
    pub fn open(path: PathBuf) -> Result<Self> {
        Ok(Self {
            db: sled::open(path)?,
            page_locks: std::sync::Arc::new(std::array::from_fn(|_| tokio::sync::Mutex::new(()))),
        })
    }

    pub fn get(&self, key: &str) -> Result<Option<String>> {
        let Some(raw) = self.db.get(key)? else {
            return Ok(None);
        };
        let envelope: CacheEnvelope = serde_json::from_slice(&raw)?;
        if envelope.expires_at < now_seconds() {
            self.db.remove(key)?;
            return Ok(None);
        }
        Ok(Some(envelope.body))
    }

    pub fn set(&self, key: &str, body: &str, ttl_seconds: u64) -> Result<()> {
        let envelope = CacheEnvelope {
            expires_at: now_seconds() + ttl_seconds,
            body: body.to_string(),
        };
        self.db.insert(key, serde_json::to_vec(&envelope)?)?;
        self.db.flush()?;
        Ok(())
    }

    pub async fn chapter_page(
        &self,
        client: &crate::mangadex::MangaDexClient,
        address: &str,
        read: bool,
    ) -> Result<Vec<u8>> {
        use std::hash::{Hash, Hasher};
        let (url, key) = crate::mangadex::MangaDexClient::page_location(address)?;
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        key.hash(&mut hasher);
        let _lock = self.page_locks[hasher.finish() as usize % self.page_locks.len()]
            .lock()
            .await;
        if read {
            if let Some(bytes) = self.db.get(&key)? {
                return Ok(bytes.to_vec());
            }
        } else if self.db.contains_key(&key)? {
            return Ok(Vec::new());
        }
        let bytes = client.download_page(url).await?;
        anyhow::ensure!(!bytes.is_empty(), "Página vazia");
        self.db.insert(key, bytes.as_slice())?;
        Ok(if read { bytes } else { Vec::new() })
    }

    pub fn clear(&self) -> Result<()> {
        self.db.clear()?;
        self.db.flush()?;
        Ok(())
    }
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mangadex::MangaDexClient;

    #[test]
    fn chapter_pages_survive_restart_and_node_changes_until_cache_clear() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let first = "https://first.mangadex.network/access/data/hash/page.png";
        let replacement = "https://second.mangadex.network/new/data/hash/page.png";
        let (_, key) = MangaDexClient::page_location(first).unwrap();
        let cache = ApiCache::open(path.clone()).unwrap();
        cache.db.insert(&key, b"cached image").unwrap();
        cache.db.flush().unwrap();
        drop(cache);

        let cache = ApiCache::open(path.clone()).unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async {
            let client = MangaDexClient::new("Mangaba-test".into(), None).unwrap();
            assert!(cache
                .chapter_page(&client, replacement, false)
                .await
                .unwrap()
                .is_empty());
            assert_eq!(
                cache
                    .chapter_page(&client, replacement, true)
                    .await
                    .unwrap(),
                b"cached image"
            );
        });
        cache.clear().unwrap();
        assert!(!cache.db.contains_key(key).unwrap());
        drop(cache);
        std::fs::remove_dir_all(path).unwrap();
    }
}
