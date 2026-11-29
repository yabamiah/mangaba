use chrono::{DateTime, Utc};
use reqwest::{RequestBuilder, Response, Url};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::Mutex;

#[derive(Clone, Serialize)]
pub struct IntegrationEvent {
    time: DateTime<Utc>,
    operation: &'static str,
    result: String,
}

static EVENTS: Mutex<VecDeque<IntegrationEvent>> = Mutex::new(VecDeque::new());

pub fn record(operation: &'static str, result: String) {
    let mut events = EVENTS.lock().unwrap_or_else(|err| err.into_inner());
    if events.len() == 100 {
        events.pop_back();
    }
    events.push_front(IntegrationEvent {
        time: Utc::now(),
        operation,
        result,
    });
}

#[tauri::command]
pub fn get_mangadex_logs() -> Vec<IntegrationEvent> {
    EVENTS
        .lock()
        .unwrap_or_else(|err| err.into_inner())
        .iter()
        .cloned()
        .collect()
}

pub fn api_operation(url: &Url) -> &'static str {
    match url.path() {
        "/manga" => "Consultar catálogo",
        "/user/me" => "Consultar conta",
        "/user/follows/manga" => "Consultar mangás seguidos",
        "/user/follows/group" => "Consultar grupos seguidos",
        "/manga/status" => "Consultar status de leitura",
        "/rating" => "Consultar avaliações",
        p if p.ends_with("/feed") => "Listar capítulos",
        p if p.starts_with("/at-home/") => "Localizar páginas do capítulo",
        p if p.starts_with("/cover") => "Consultar capas",
        _ => "Consultar mangá",
    }
}

pub async fn send(operation: &'static str, request: RequestBuilder) -> reqwest::Result<Response> {
    let result = request.send().await;
    let message = match &result {
        Ok(response) => format!("HTTP {}", response.status().as_u16()),
        Err(err) if err.is_timeout() => "Tempo de espera esgotado".into(),
        Err(err) if err.is_connect() => "Falha ao conectar".into(),
        Err(_) => "Falha na requisição".into(),
    };
    record(operation, message);
    result
}
