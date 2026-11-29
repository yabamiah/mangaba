use crate::profile_models::{
    CustomFileEntry, CustomFilesCatalog, ProfileAiSkillInfo, ProfileAssetRef, ProfileAvatar,
    ProfileBackground, ProfileBanner, ProfileBlock, ProfileConfigV2, ProfileShowcaseData,
    ProfileSyncResult, ProfileTheme, UserFavorite, UserProfilePayload,
};
use crate::{secure_store, AppState};
use base64::Engine;
use chrono::{DateTime, Utc};
use regex::Regex;
use reqwest::Url;
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

type CommandResult<T> = Result<T, String>;

const DEFAULT_PROFILE_ID: &str = "default";
const MAX_PROFILE_IMAGE_BYTES: usize = 5 * 1024 * 1024;
const MAX_CUSTOM_TEXT_BYTES: usize = 512 * 1024;
const MAX_ABOUT_MARKDOWN_BYTES: usize = 50_000;
const MAX_VISIBLE_ITEMS: u32 = 60;

pub fn default_profile_config() -> ProfileConfigV2 {
    ProfileConfigV2 {
        schema_version: 2,
        theme: ProfileTheme {
            accent: "#d17a5f".to_string(),
            mode: "light".to_string(),
            radius: "lg".to_string(),
            font: "sans".to_string(),
            background: ProfileBackground {
                bg_type: "color".to_string(),
                value: "#faf6f0".to_string(),
                image: None,
                overlay: 0.35,
                blur: 0.0,
            },
        },
        banner: ProfileBanner {
            banner_type: "gradient".to_string(),
            src: None,
            position: "center 30%".to_string(),
            manga_id: None,
            blur: None,
        },
        avatar: ProfileAvatar {
            src: None,
            fallback: "initials".to_string(),
            shape: None,
            use_in_app_header: None,
        },
        sidebar: vec![
            "status".to_string(),
            "achievements".to_string(),
            "links".to_string(),
        ],
        blocks: vec![
            ProfileBlock::About {
                id: "about".to_string(),
                visible: true,
                title: "Bem-vindo".to_string(),
                markdown: "Escreva algo sobre você e o que gosta de ler.".to_string(),
            },
            ProfileBlock::MangaGrid {
                id: "reading".to_string(),
                visible: true,
                title: "Lendo agora".to_string(),
                source: "reading".to_string(),
                limit: 10,
                columns: 5,
            },
            ProfileBlock::MangaGrid {
                id: "completed".to_string(),
                visible: true,
                title: "Últimos completos".to_string(),
                source: "recentCompleted".to_string(),
                limit: 5,
                columns: 5,
            },
            ProfileBlock::Stats {
                id: "stats".to_string(),
                visible: true,
                show: vec![
                    "statusCounts".to_string(),
                    "totalEntries".to_string(),
                    "chapters".to_string(),
                    "volumes".to_string(),
                    "days".to_string(),
                    "meanScore".to_string(),
                    "reread".to_string(),
                    "recentUpdates".to_string(),
                ],
            },
            ProfileBlock::Favorites {
                id: "favorites".to_string(),
                visible: true,
                tabs: vec![
                    "manga".to_string(),
                    "characters".to_string(),
                    "authors".to_string(),
                    "groups".to_string(),
                ],
            },
        ],
        identity: None,
        links: None,
        customization: None,
    }
}

pub fn migrate_profile_value(raw: Value) -> Result<(ProfileConfigV2, bool), String> {
    let mut obj = match raw {
        Value::Object(map) => map,
        _ => return Err("Perfil deve ser um objeto JSON".to_string()),
    };

    let schema_ver = match obj.get("schemaVersion") {
        None | Some(Value::Null) => 1,
        Some(Value::Number(n)) => n
            .as_u64()
            .ok_or_else(|| "schemaVersion inválido".to_string())?,
        Some(_) => return Err("schemaVersion deve ser um número".to_string()),
    };

    if schema_ver == 0 || schema_ver > 2 {
        return Err(format!("schemaVersion não suportado: {schema_ver}"));
    }

    let migrated = schema_ver < 2;

    if migrated {
        let has_recognizable_v1_field = [
            "schemaVersion",
            "theme",
            "banner",
            "avatar",
            "sidebar",
            "blocks",
            "identity",
            "links",
            "customization",
        ]
        .iter()
        .any(|k| obj.contains_key(*k));
        if !has_recognizable_v1_field {
            return Err("Objeto de perfil v1 vazio ou irreconhecível".to_string());
        }

        let defaults_val = serde_json::to_value(default_profile_config())
            .map_err(|e| format!("Falha interna ao serializar padrão: {e}"))?;
        let defaults_obj = defaults_val.as_object().cloned().unwrap_or_default();

        obj.insert("schemaVersion".to_string(), Value::from(2));

        // Normalize theme (treat explicit null the same as missing)
        let default_theme = defaults_obj
            .get("theme")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        if !obj.contains_key("theme") || obj["theme"].is_null() {
            obj.insert("theme".to_string(), Value::Object(default_theme.clone()));
        }
        if let Some(theme_map) = obj.get_mut("theme").and_then(|v| v.as_object_mut()) {
            for k in ["accent", "mode", "radius", "font"] {
                if !theme_map.contains_key(k) || theme_map[k].is_null() {
                    if let Some(def) = default_theme.get(k) {
                        theme_map.insert(k.to_string(), def.clone());
                    }
                }
            }
            let default_bg = default_theme
                .get("background")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            if !theme_map.contains_key("background") || theme_map["background"].is_null() {
                theme_map.insert("background".to_string(), Value::Object(default_bg.clone()));
            }
            if let Some(bg_map) = theme_map
                .get_mut("background")
                .and_then(|v| v.as_object_mut())
            {
                for (k, def) in &default_bg {
                    if !bg_map.contains_key(k) || bg_map[k].is_null() {
                        bg_map.insert(k.clone(), def.clone());
                    }
                }
            }
        }

        // Normalize banner (treat explicit null the same as missing)
        let default_banner = defaults_obj
            .get("banner")
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        if !obj.contains_key("banner") || obj["banner"].is_null() {
            obj.insert("banner".to_string(), Value::Object(default_banner.clone()));
        }
        if let Some(banner_map) = obj.get_mut("banner").and_then(|v| v.as_object_mut()) {
            for (k, def) in &default_banner {
                if !banner_map.contains_key(k) || banner_map[k].is_null() {
                    banner_map.insert(k.clone(), def.clone());
                }
            }
        }

        // Normalize avatar (string | null | partial object)
        let avatar_val = obj.get("avatar").cloned().unwrap_or(Value::Null);
        let normalized_avatar = match avatar_val {
            Value::Null => serde_json::json!({ "src": null, "fallback": "initials" }),
            Value::String(src) => {
                let trimmed = src.trim();
                let src_val = if trimmed.is_empty() {
                    Value::Null
                } else {
                    Value::String(trimmed.to_string())
                };
                serde_json::json!({ "src": src_val, "fallback": "initials" })
            }
            Value::Object(mut av_map) => {
                let empty_src = av_map
                    .get("src")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().is_empty())
                    .unwrap_or(false);
                if !av_map.contains_key("src") || empty_src {
                    av_map.insert("src".to_string(), Value::Null);
                }
                if !av_map.contains_key("fallback") || av_map["fallback"].is_null() {
                    av_map.insert(
                        "fallback".to_string(),
                        Value::String("initials".to_string()),
                    );
                }
                Value::Object(av_map)
            }
            _ => return Err("Campo avatar inválido".to_string()),
        };
        obj.insert("avatar".to_string(), normalized_avatar);

        // Normalize sidebar
        if !obj.contains_key("sidebar") || obj["sidebar"].is_null() {
            if let Some(def_sidebar) = defaults_obj.get("sidebar") {
                obj.insert("sidebar".to_string(), def_sidebar.clone());
            }
        }

        // Normalize blocks
        if !obj.contains_key("blocks") || obj["blocks"].is_null() {
            if let Some(def_blocks) = defaults_obj.get("blocks") {
                obj.insert("blocks".to_string(), def_blocks.clone());
            }
        } else if let Some(blocks_arr) = obj.get_mut("blocks").and_then(|v| v.as_array_mut()) {
            let mut used_ids: HashSet<String> = HashSet::new();
            for block in blocks_arr.iter() {
                if let Some(existing_id) = block
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    used_ids.insert(existing_id.to_string());
                }
            }

            for block in blocks_arr.iter_mut() {
                let Some(bmap) = block.as_object_mut() else {
                    return Err("Cada bloco deve ser um objeto".to_string());
                };
                if !bmap.contains_key("visible") || bmap["visible"].is_null() {
                    bmap.insert("visible".to_string(), Value::Bool(true));
                }

                let block_type = bmap
                    .get("type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();

                let needs_id = bmap
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().is_empty())
                    .unwrap_or(true);
                if needs_id {
                    let base = match block_type.as_str() {
                        "about" => "about",
                        "stats" => "stats",
                        "favorites" => "favorites",
                        "mangaGrid" => {
                            let src = bmap
                                .get("source")
                                .and_then(|v| v.as_str())
                                .unwrap_or("mangaGrid");
                            if src == "recentCompleted" {
                                "completed"
                            } else if !src.trim().is_empty() {
                                src
                            } else {
                                "mangaGrid"
                            }
                        }
                        _ => "block",
                    };
                    let mut candidate = base.to_string();
                    let mut suffix = 2usize;
                    while used_ids.contains(&candidate) {
                        candidate = format!("{base}-{suffix}");
                        suffix += 1;
                    }
                    used_ids.insert(candidate.clone());
                    bmap.insert("id".to_string(), Value::String(candidate));
                }

                fill_v1_block_defaults(bmap, &block_type);
            }
        }
    }

    let mut config: ProfileConfigV2 = serde_json::from_value(Value::Object(obj))
        .map_err(|e| format!("Estrutura de perfil v2 inválida: {e}"))?;
    validate_and_sanitize_profile(&mut config)?;
    Ok((config, migrated))
}

fn fill_v1_block_defaults(bmap: &mut Map<String, Value>, block_type: &str) {
    match block_type {
        "about" => {
            if !bmap.contains_key("title") || bmap["title"].is_null() {
                bmap.insert("title".to_string(), Value::String("Sobre".to_string()));
            }
            if !bmap.contains_key("markdown") || bmap["markdown"].is_null() {
                bmap.insert("markdown".to_string(), Value::String(String::new()));
            }
        }
        "mangaGrid" => {
            if !bmap.contains_key("title") || bmap["title"].is_null() {
                bmap.insert("title".to_string(), Value::String("Mangás".to_string()));
            }
            if !bmap.contains_key("source") || bmap["source"].is_null() {
                bmap.insert("source".to_string(), Value::String("reading".to_string()));
            }
            if !bmap.contains_key("limit") || bmap["limit"].is_null() {
                bmap.insert("limit".to_string(), Value::from(10));
            }
            if !bmap.contains_key("columns") || bmap["columns"].is_null() {
                bmap.insert("columns".to_string(), Value::from(5));
            }
        }
        "stats" if !bmap.contains_key("show") || bmap["show"].is_null() => {
            bmap.insert(
                "show".to_string(),
                serde_json::json!([
                    "statusCounts",
                    "totalEntries",
                    "chapters",
                    "volumes",
                    "days",
                    "meanScore",
                    "reread",
                    "recentUpdates"
                ]),
            );
        }
        "favorites" if !bmap.contains_key("tabs") || bmap["tabs"].is_null() => {
            bmap.insert(
                "tabs".to_string(),
                serde_json::json!(["manga", "characters", "authors", "groups"]),
            );
        }
        _ => {}
    }
}

pub fn validate_and_sanitize_profile(cfg: &mut ProfileConfigV2) -> Result<(), String> {
    if cfg.schema_version != 2 {
        return Err(format!(
            "schemaVersion deve ser 2, recebido {}",
            cfg.schema_version
        ));
    }

    let hex_re = Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap();
    if !hex_re.is_match(&cfg.theme.accent) {
        return Err("theme.accent deve ser um hex válido (#rrggbb)".to_string());
    }
    if !matches!(cfg.theme.mode.as_str(), "light" | "dark" | "auto") {
        return Err("theme.mode deve ser light, dark ou auto".to_string());
    }
    if !matches!(cfg.theme.radius.as_str(), "sm" | "md" | "lg") {
        return Err("theme.radius deve ser sm, md ou lg".to_string());
    }
    if !matches!(cfg.theme.font.as_str(), "sans" | "serif") {
        return Err("theme.font deve ser sans ou serif".to_string());
    }

    let bg = &cfg.theme.background;
    if !matches!(bg.bg_type.as_str(), "color" | "gradient" | "image") {
        return Err("theme.background.type deve ser color, gradient ou image".to_string());
    }
    if matches!(bg.bg_type.as_str(), "color" | "gradient") && bg.value.trim().is_empty() {
        return Err("theme.background.value não pode ser vazio".to_string());
    }
    validate_safe_css_value(&bg.value, &bg.bg_type, "theme.background.value")?;
    if let Some(ref img) = bg.image {
        validate_image_ref(img, "theme.background.image")?;
    }
    if !bg.overlay.is_finite() || !(0.0..=1.0).contains(&bg.overlay) {
        return Err("theme.background.overlay deve estar entre 0 e 1".to_string());
    }
    if !bg.blur.is_finite() || !(0.0..=24.0).contains(&bg.blur) {
        return Err("theme.background.blur deve estar entre 0 e 24".to_string());
    }

    if !matches!(
        cfg.banner.banner_type.as_str(),
        "image" | "gradient" | "cover-blur"
    ) {
        return Err("banner.type deve ser image, gradient ou cover-blur".to_string());
    }
    if let Some(ref src) = cfg.banner.src {
        if cfg.banner.banner_type == "cover-blur" {
            let uuid_like = Regex::new(r"^[a-zA-Z0-9_-]{1,80}$").unwrap();
            if !uuid_like.is_match(src) {
                validate_image_ref(src, "banner.src")?;
            }
        } else {
            validate_image_ref(src, "banner.src")?;
        }
    }
    let pos_re = Regex::new(r"^[a-zA-Z0-9%\s.\-]{1,64}$").unwrap();
    if !pos_re.is_match(&cfg.banner.position) {
        return Err("banner.position contém caracteres inválidos".to_string());
    }
    if let Some(b) = cfg.banner.blur {
        if !b.is_finite() || !(0.0..=24.0).contains(&b) {
            return Err("banner.blur deve estar entre 0 e 24".to_string());
        }
    }

    if let Some(ref src) = cfg.avatar.src {
        validate_image_ref(src, "avatar.src")?;
    }
    if cfg.avatar.fallback != "initials" {
        return Err("avatar.fallback deve ser 'initials'".to_string());
    }
    if let Some(ref shape) = cfg.avatar.shape {
        if !matches!(shape.as_str(), "circle" | "rounded") {
            return Err("avatar.shape deve ser circle ou rounded".to_string());
        }
    }

    let mut sidebar_seen = HashSet::new();
    for item in &cfg.sidebar {
        if !matches!(item.as_str(), "status" | "achievements" | "links") {
            return Err(format!("Seção de sidebar inválida: {item}"));
        }
        if !sidebar_seen.insert(item.clone()) {
            return Err(format!("Seção de sidebar duplicada: {item}"));
        }
    }

    if let Some(ref links) = cfg.links {
        if links.len() > 20 {
            return Err("Máximo de 20 links externos".to_string());
        }
        for link in links {
            if link.label.trim().is_empty() || link.label.len() > 80 {
                return Err("Label de link deve ter entre 1 e 80 caracteres".to_string());
            }
            reject_dangerous_markup(&link.label, "links[].label")?;
            validate_external_https_url(&link.url, "links[].url")?;
        }
    }

    if let Some(ref identity) = cfg.identity {
        for (field, val, max_len) in [
            (
                "identity.displayName",
                identity.display_name.as_deref(),
                160usize,
            ),
            ("identity.handle", identity.handle.as_deref(), 160),
            ("identity.status", identity.status.as_deref(), 160),
            ("identity.location", identity.location.as_deref(), 160),
            ("identity.gender", identity.gender.as_deref(), 160),
            ("identity.birthday", identity.birthday.as_deref(), 160),
            ("identity.joinedAt", identity.joined_at.as_deref(), 64),
        ] {
            if let Some(text) = val {
                if text.len() > max_len {
                    return Err(format!("{field} excede {max_len} caracteres"));
                }
                reject_dangerous_markup(text, field)?;
            }
        }
    }

    if let Some(ref custom) = cfg.customization {
        if let Some(ref theme_name) = custom.active_theme {
            validate_custom_filename("theme", theme_name)?;
        }
        if let Some(ref snippets) = custom.active_snippets {
            if snippets.len() > 30 {
                return Err("Máximo de 30 snippets ativos".to_string());
            }
            for s in snippets {
                validate_custom_filename("snippet", s)?;
            }
        }
        if let Some(ref layout_name) = custom.active_layout {
            validate_custom_filename("layout", layout_name)?;
        }
    }

    let mut block_ids = HashSet::new();
    let mut total_visible_items: u32 = 0;
    let id_re = Regex::new(r"^[a-zA-Z0-9_-]{1,64}$").unwrap();

    for block in &cfg.blocks {
        let id = match block {
            ProfileBlock::About { id, .. }
            | ProfileBlock::MangaGrid { id, .. }
            | ProfileBlock::Stats { id, .. }
            | ProfileBlock::Favorites { id, .. }
            | ProfileBlock::Callout { id, .. }
            | ProfileBlock::HighlightList { id, .. }
            | ProfileBlock::DecorativeImage { id, .. }
            | ProfileBlock::Divider { id, .. } => id,
        };
        if !id_re.is_match(id) {
            return Err(format!("blocks[].id inválido: '{id}'"));
        }
        if !block_ids.insert(id.clone()) {
            return Err(format!("blocks[].id duplicado: '{id}'"));
        }

        match block {
            ProfileBlock::About {
                title, markdown, ..
            } => {
                if title.len() > 120 {
                    return Err("about.title excede 120 caracteres".to_string());
                }
                if markdown.len() > MAX_ABOUT_MARKDOWN_BYTES {
                    return Err("about.markdown excede o limite de 50 KB".to_string());
                }
                reject_dangerous_markup(title, "about.title")?;
                reject_dangerous_markdown(markdown, "about.markdown")?;
            }
            ProfileBlock::MangaGrid {
                visible,
                title,
                source,
                limit,
                columns,
                ..
            } => {
                if title.len() > 120 {
                    return Err("mangaGrid.title excede 120 caracteres".to_string());
                }
                reject_dangerous_markup(title, "mangaGrid.title")?;
                if !matches!(
                    source.as_str(),
                    "reading"
                        | "completed"
                        | "recentCompleted"
                        | "on_hold"
                        | "dropped"
                        | "plan_to_read"
                        | "re_reading"
                ) {
                    return Err(format!("mangaGrid.source inválido: {source}"));
                }
                if !(1..=20).contains(limit) {
                    return Err(format!(
                        "mangaGrid.limit deve estar entre 1 e 20 (recebido {limit})"
                    ));
                }
                if !(2..=6).contains(columns) {
                    return Err(format!(
                        "mangaGrid.columns deve estar entre 2 e 6 (recebido {columns})"
                    ));
                }
                if *visible {
                    total_visible_items = total_visible_items.saturating_add(*limit);
                }
            }
            ProfileBlock::Stats { show, .. } => {
                let mut seen = HashSet::new();
                for field in show {
                    if !matches!(
                        field.as_str(),
                        "statusCounts"
                            | "totalEntries"
                            | "chapters"
                            | "volumes"
                            | "days"
                            | "meanScore"
                            | "reread"
                            | "recentUpdates"
                    ) {
                        return Err(format!("Campo stats.show inválido: {field}"));
                    }
                    if !seen.insert(field.clone()) {
                        return Err(format!("Campo stats.show duplicado: {field}"));
                    }
                }
            }
            ProfileBlock::Favorites { tabs, .. } => {
                let mut seen = HashSet::new();
                for tab in tabs {
                    if !matches!(tab.as_str(), "manga" | "characters" | "authors" | "groups") {
                        return Err(format!("Aba de favoritos inválida: {tab}"));
                    }
                    if !seen.insert(tab.clone()) {
                        return Err(format!("Aba de favoritos duplicada: {tab}"));
                    }
                }
            }
            ProfileBlock::Callout {
                title,
                markdown,
                body,
                variant,
                icon,
                ..
            } => {
                if let Some(t) = title {
                    if t.len() > 120 {
                        return Err("callout.title excede 120 caracteres".to_string());
                    }
                    reject_dangerous_markup(t, "callout.title")?;
                }
                for (field, val) in [("callout.markdown", markdown), ("callout.body", body)] {
                    if let Some(md) = val {
                        if md.len() > MAX_ABOUT_MARKDOWN_BYTES {
                            return Err(format!("{field} excede o limite de 50 KB"));
                        }
                        reject_dangerous_markdown(md, field)?;
                    }
                }
                if let Some(v) = variant {
                    reject_dangerous_markup(v, "callout.variant")?;
                }
                if let Some(ic) = icon {
                    reject_dangerous_markup(ic, "callout.icon")?;
                }
            }
            ProfileBlock::HighlightList {
                title,
                source,
                items,
                ..
            } => {
                if let Some(t) = title {
                    if t.len() > 120 {
                        return Err("highlightList.title excede 120 caracteres".to_string());
                    }
                    reject_dangerous_markup(t, "highlightList.title")?;
                }
                if let Some(s) = source {
                    reject_dangerous_markup(s, "highlightList.source")?;
                }
                if let Some(list) = items {
                    for item in list {
                        if let Some(tag) = &item.tag {
                            reject_dangerous_markup(tag, "highlightList.items[].tag")?;
                        }
                        reject_dangerous_markup(&item.label, "highlightList.items[].label")?;
                        if let Some(detail) = &item.detail {
                            reject_dangerous_markup(detail, "highlightList.items[].detail")?;
                        }
                    }
                }
            }
            ProfileBlock::DecorativeImage { src, alt, .. } => {
                if let Some(s) = src {
                    if !s.trim().is_empty() {
                        validate_image_ref(s, "decorativeImage.src")?;
                    }
                }
                if let Some(a) = alt {
                    reject_dangerous_markup(a, "decorativeImage.alt")?;
                }
            }
            ProfileBlock::Divider { .. } => {}
        }
    }

    if total_visible_items > MAX_VISIBLE_ITEMS {
        return Err(format!(
            "Total de itens visíveis ({total_visible_items}) excede o limite global de {MAX_VISIBLE_ITEMS}"
        ));
    }

    Ok(())
}

fn validate_safe_css_value(value: &str, bg_type: &str, field: &str) -> Result<(), String> {
    if value.len() > 512 {
        return Err(format!("{field} excede 512 caracteres"));
    }
    for forbidden_raw in ["/*", "*/", "\\", ";", "{", "}", "<", ">", "//"] {
        if value.contains(forbidden_raw) {
            return Err(format!(
                "{field} contém construção CSS não permitida ({forbidden_raw})"
            ));
        }
    }
    let lower = value.to_ascii_lowercase();
    for forbidden in [
        "expression(",
        "expression (",
        "javascript:",
        "vbscript:",
        "behavior:",
        "-moz-binding",
        "http://",
        "data:text/html",
        "data:image/svg+xml",
        "file://",
    ] {
        if lower.contains(forbidden) {
            return Err(format!(
                "{field} contém construção CSS não permitida ({forbidden})"
            ));
        }
    }
    let expr_re = Regex::new(r"(?i)\bexpression\s*\(").unwrap();
    let behavior_re = Regex::new(r"(?i)\bbehavior\s*:").unwrap();
    let script_scheme_re = Regex::new(r"(?i)(?:javascript|vbscript)\s*:").unwrap();
    let bad_data_re = Regex::new(r"(?i)data\s*:\s*(?:text/html|image/svg\+xml)").unwrap();
    if expr_re.is_match(value)
        || behavior_re.is_match(value)
        || script_scheme_re.is_match(value)
        || bad_data_re.is_match(value)
    {
        return Err(format!("{field} contém construção CSS não permitida"));
    }
    if matches!(bg_type, "color" | "gradient") {
        let url_re = Regex::new(r"(?i)\burl\s*\(").unwrap();
        if url_re.is_match(value) {
            return Err(format!(
                "{field}: url() não é permitido quando background.type é '{bg_type}'"
            ));
        }
    }
    Ok(())
}

pub fn validate_external_https_url(raw: &str, field: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(format!("{field}: URL inválida"));
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") {
        return Err(format!("{field}: apenas URLs https:// são permitidas"));
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || matches!(c, '<' | '>' | '"' | '\''))
    {
        return Err(format!("{field}: URL contém caracteres inválidos"));
    }
    let parsed = Url::parse(trimmed).map_err(|_| format!("{field}: URL malformada"))?;
    if parsed.scheme() != "https" || parsed.host_str().is_none() {
        return Err(format!("{field}: URL https:// requer host válido"));
    }
    Ok(trimmed.to_string())
}

pub fn validate_image_ref(raw: &str, field: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{field}: referência de imagem vazia"));
    }
    if trimmed.chars().any(|c| {
        c.is_whitespace() || c.is_control() || matches!(c, '\\' | '"' | '\'' | ')' | '<' | '>')
    }) {
        return Err(format!(
            "{field}: referência de imagem contém caracteres inválidos"
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    if trimmed.contains("..") || lower.contains("%2e") {
        return Err(format!("{field}: path traversal bloqueado"));
    }

    // Reject explicit dangerous schemes early
    for bad in [
        "javascript:",
        "vbscript:",
        "data:text/html",
        "data:image/svg+xml",
        "file://",
    ] {
        if lower.starts_with(bad) || lower.contains(bad) {
            return Err(format!("{field}: esquema de imagem bloqueado ({bad})"));
        }
    }
    if lower.starts_with("//") {
        return Err(format!("{field}: URL protocol-relative bloqueada"));
    }

    // 1. Tauri asset protocol URLs (must precede generic https:// so https://asset.localhost/ is constrained)
    if lower.starts_with("asset://")
        || lower.starts_with("http://asset.localhost/")
        || lower.starts_with("https://asset.localhost/")
    {
        if trimmed.contains(';') {
            return Err(format!(
                "{field}: URL de ativo contém caractere ';' inválido"
            ));
        }
        let path_part = trimmed
            .split(['?', '#'])
            .next()
            .unwrap_or(trimmed)
            .to_ascii_lowercase();
        if ![".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]
            .iter()
            .any(|ext| path_part.ends_with(ext))
        {
            return Err(format!("{field}: extensão de ativo não permitida"));
        }
        return Ok(());
    }

    // 2. Safe https:// remote image
    if lower.starts_with("https://") {
        if trimmed.contains(';') {
            return Err(format!(
                "{field}: referência de imagem contém caractere ';' inválido"
            ));
        }
        let parsed = Url::parse(trimmed).map_err(|_| format!("{field}: URL https:// inválida"))?;
        if parsed.scheme() != "https" || parsed.host_str().is_none() {
            return Err(format!("{field}: URL https:// sem host"));
        }
        return Ok(());
    }

    // 3. App-managed relative path: profile-custom/assets/<safe_file>
    if let Some(rest) = trimmed.strip_prefix("profile-custom/assets/") {
        let re =
            Regex::new(r"(?i)^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.(png|jpg|jpeg|webp|gif|avif)$")
                .unwrap();
        if !re.is_match(rest) || rest.contains("..") {
            return Err(format!("{field}: caminho de ativo local inválido"));
        }
        return Ok(());
    }

    // 3b. Local bundled / mock cover path: /mock-covers/<safe_file>
    if let Some(rest) = trimmed.strip_prefix("/mock-covers/") {
        let re =
            Regex::new(r"(?i)^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.(png|jpg|jpeg|webp|gif|avif)$")
                .unwrap();
        if !re.is_match(rest) || rest.contains("..") {
            return Err(format!("{field}: caminho /mock-covers/ inválido"));
        }
        return Ok(());
    }

    // 4. Safe raster data:image/(png|jpeg|webp|gif|avif);base64,...
    if lower.starts_with("data:image/") {
        let allowed_prefixes = [
            "data:image/png;base64,",
            "data:image/jpeg;base64,",
            "data:image/webp;base64,",
            "data:image/gif;base64,",
            "data:image/avif;base64,",
        ];
        if let Some(prefix) = allowed_prefixes.iter().find(|p| lower.starts_with(**p)) {
            let b64_part = &trimmed[prefix.len()..];
            if b64_part.is_empty()
                || b64_part.len() > (MAX_PROFILE_IMAGE_BYTES * 4 / 3) + 64
                || !b64_part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=')
            {
                return Err(format!("{field}: data URL inválida ou excede 5 MB"));
            }
            return Ok(());
        }
        return Err(format!(
            "{field}: apenas data:image/(png|jpeg|webp|gif|avif);base64 é permitido"
        ));
    }

    Err(format!(
        "{field}: origem de imagem não permitida (use imagem local ou https://)"
    ))
}

fn reject_dangerous_markup(text: &str, field: &str) -> Result<(), String> {
    let lower = text.to_ascii_lowercase();
    let handler_re = Regex::new(r"(?i)\bon[a-z]+\s*=").unwrap();
    if lower.contains("<script")
        || lower.contains("<iframe")
        || lower.contains("javascript:")
        || lower.contains("vbscript:")
        || lower.contains("data:text/html")
        || lower.contains("data:image/svg+xml")
        || handler_re.is_match(text)
    {
        return Err(format!("{field} contém conteúdo ativo não permitido"));
    }
    Ok(())
}

fn has_unsafe_protocol_relative_or_scheme(text: &str) -> Option<&'static str> {
    let lower = text.to_ascii_lowercase();
    if lower.contains("http://") {
        return Some("http://");
    }
    if lower.contains("file://") {
        return Some("file://");
    }
    let non_https_scheme_re = Regex::new(r"(?i)([a-z][a-z0-9+.-]*)://").unwrap();
    for cap in non_https_scheme_re.captures_iter(&lower) {
        if let Some(scheme) = cap.get(1) {
            if scheme.as_str() != "https" {
                return Some("esquema não-https://");
            }
        }
    }
    let proto_rel_re = Regex::new(r#"(?i)(?:^|[\s(\[<"';=,])//[^\s)\]>]+"#).unwrap();
    if proto_rel_re.is_match(text) {
        return Some("URL protocol-relative //");
    }
    let paren_proto_rel_re = Regex::new(r"(?i)\(\s*//").unwrap();
    if paren_proto_rel_re.is_match(text) {
        return Some("URL protocol-relative //");
    }
    None
}

fn reject_dangerous_markdown(markdown: &str, field: &str) -> Result<(), String> {
    reject_dangerous_markup(markdown, field)?;
    if let Some(reason) = has_unsafe_protocol_relative_or_scheme(markdown) {
        return Err(format!(
            "{field}: links inseguros ({reason}) são bloqueados; use https://"
        ));
    }
    Ok(())
}

// ---------- Profile CRUD Commands ----------

#[tauri::command]
pub fn get_user_profile(state: State<'_, AppState>) -> CommandResult<UserProfilePayload> {
    if let Some((raw_json, _schema_ver, updated_at)) = state
        .db
        .get_user_profile_raw(DEFAULT_PROFILE_ID)
        .map_err(|e| e.to_string())?
    {
        let raw_val: Value = serde_json::from_str(&raw_json)
            .map_err(|e| format!("JSON de perfil corrompido: {e}"))?;
        let (config, migrated) = migrate_profile_value(raw_val)?;
        if migrated {
            let now = Utc::now().to_rfc3339();
            let serialized = serde_json::to_string(&config).map_err(|e| e.to_string())?;
            state
                .db
                .upsert_user_profile_raw(DEFAULT_PROFILE_ID, &serialized, 2, &now)
                .map_err(|e| e.to_string())?;
            return Ok(UserProfilePayload {
                profile: config,
                migrated_from_v1: true,
                updated_at: now,
            });
        }
        return Ok(UserProfilePayload {
            profile: config,
            migrated_from_v1: false,
            updated_at,
        });
    }

    let default_cfg = default_profile_config();
    let now = Utc::now().to_rfc3339();
    let serialized = serde_json::to_string(&default_cfg).map_err(|e| e.to_string())?;
    state
        .db
        .upsert_user_profile_raw(DEFAULT_PROFILE_ID, &serialized, 2, &now)
        .map_err(|e| e.to_string())?;
    Ok(UserProfilePayload {
        profile: default_cfg,
        migrated_from_v1: false,
        updated_at: now,
    })
}

#[tauri::command]
pub fn save_user_profile(
    state: State<'_, AppState>,
    mut data: ProfileConfigV2,
) -> CommandResult<UserProfilePayload> {
    validate_and_sanitize_profile(&mut data)?;
    let now = Utc::now().to_rfc3339();
    let serialized = serde_json::to_string(&data).map_err(|e| e.to_string())?;
    state
        .db
        .upsert_user_profile_raw(DEFAULT_PROFILE_ID, &serialized, 2, &now)
        .map_err(|e| e.to_string())?;
    Ok(UserProfilePayload {
        profile: data,
        migrated_from_v1: false,
        updated_at: now,
    })
}

#[tauri::command]
pub fn reset_user_profile(state: State<'_, AppState>) -> CommandResult<UserProfilePayload> {
    let default_cfg = default_profile_config();
    let now = Utc::now().to_rfc3339();
    let serialized = serde_json::to_string(&default_cfg).map_err(|e| e.to_string())?;
    state
        .db
        .upsert_user_profile_raw(DEFAULT_PROFILE_ID, &serialized, 2, &now)
        .map_err(|e| e.to_string())?;
    Ok(UserProfilePayload {
        profile: default_cfg,
        migrated_from_v1: false,
        updated_at: now,
    })
}

#[tauri::command]
pub fn export_user_profile_json(state: State<'_, AppState>) -> CommandResult<String> {
    let payload = get_user_profile(state)?;
    serde_json::to_string_pretty(&payload.profile).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_user_profile_json(
    state: State<'_, AppState>,
    raw_json: String,
) -> CommandResult<UserProfilePayload> {
    if raw_json.len() > MAX_CUSTOM_TEXT_BYTES {
        return Err("Arquivo de perfil excede 512 KB".to_string());
    }
    let val: Value = serde_json::from_str(&raw_json).map_err(|e| format!("JSON inválido: {e}"))?;
    let (config, migrated) = migrate_profile_value(val)?;
    let now = Utc::now().to_rfc3339();
    let serialized = serde_json::to_string(&config).map_err(|e| e.to_string())?;
    state
        .db
        .upsert_user_profile_raw(DEFAULT_PROFILE_ID, &serialized, 2, &now)
        .map_err(|e| e.to_string())?;
    Ok(UserProfilePayload {
        profile: config,
        migrated_from_v1: migrated,
        updated_at: now,
    })
}

// ---------- Local Showcase, Status, Score, Favorites & Sync Commands ----------

#[tauri::command]
pub fn get_profile_showcase_data(state: State<'_, AppState>) -> CommandResult<ProfileShowcaseData> {
    let is_connected = state.client.has_active_auth();
    let sync_state = if is_connected { "mangadex" } else { "local" };
    let username = if is_connected {
        secure_store::get("mangadex_username")
            .ok()
            .flatten()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                state
                    .db
                    .get_setting("mangadex_synced_username")
                    .ok()
                    .flatten()
            })
    } else {
        None
    };

    state
        .db
        .get_profile_showcase_data(sync_state, username)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_manga_reading_status(
    state: State<'_, AppState>,
    manga_id: String,
    status: String,
) -> CommandResult<()> {
    state
        .db
        .set_manga_reading_status(&manga_id, &status, None)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_manga_user_score(
    state: State<'_, AppState>,
    manga_id: String,
    score: Option<f64>,
) -> CommandResult<()> {
    state
        .db
        .set_manga_user_score(&manga_id, score)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_user_favorite(
    state: State<'_, AppState>,
    category: String,
    target_id: String,
    name: String,
    subtitle: Option<String>,
    image_url: Option<String>,
) -> CommandResult<UserFavorite> {
    reject_dangerous_markup(&name, "favorite.name")?;
    if let Some(ref sub) = subtitle {
        reject_dangerous_markup(sub, "favorite.subtitle")?;
    }
    if let Some(ref img) = image_url {
        validate_image_ref(img, "favorite.imageUrl")?;
    }
    let fav = UserFavorite {
        id: uuid::Uuid::new_v4().to_string(),
        category,
        target_id,
        name: name.trim().to_string(),
        subtitle: subtitle
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        image_url,
        source: "local".to_string(),
        sort_order: 0,
        created_at: Utc::now().to_rfc3339(),
    };
    state.db.add_user_favorite(&fav).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_user_favorite(state: State<'_, AppState>, id: String) -> CommandResult<()> {
    state
        .db
        .remove_user_favorite(&id)
        .map_err(|e| e.to_string())
}

fn is_mangadex_auth_error(client: &crate::mangadex::MangaDexClient, err: &anyhow::Error) -> bool {
    if !client.has_active_auth() {
        return true;
    }
    let msg = err.to_string();
    msg.contains("mangadex_token_expired")
        || msg.contains("mangadex_not_authenticated")
        || msg.contains("401 Unauthorized")
}

fn local_fallback_sync_result(warning: String) -> ProfileSyncResult {
    ProfileSyncResult {
        sync_state: "local".to_string(),
        synced: false,
        username: None,
        synced_follows: 0,
        synced_statuses: 0,
        synced_groups: 0,
        synced_ratings: 0,
        warnings: vec![warning],
        synced_at: None,
    }
}

#[tauri::command]
pub async fn sync_mangadex_profile(state: State<'_, AppState>) -> CommandResult<ProfileSyncResult> {
    if !state.client.has_active_auth() {
        return Ok(local_fallback_sync_result(
            "mangadex_not_authenticated".to_string(),
        ));
    }

    let user = match state.client.get_current_user().await {
        Ok(u) => u,
        Err(err) => {
            if is_mangadex_auth_error(&state.client, &err) {
                return Ok(local_fallback_sync_result(err.to_string()));
            }
            return Err(err.to_string());
        }
    };

    let _ = state
        .db
        .set_setting("mangadex_synced_username", &user.username);
    if secure_store::get("mangadex_username")
        .ok()
        .flatten()
        .is_none()
    {
        let _ = secure_store::set("mangadex_username", &user.username);
    }

    let settings = state.db.get_settings().map_err(|e| e.to_string())?;
    let mut warnings = Vec::new();
    let now = Utc::now().to_rfc3339();

    // 1. Followed manga
    let followed_list = match state.client.get_followed_manga_list().await {
        Ok(list) => list,
        Err(err) => {
            if is_mangadex_auth_error(&state.client, &err) {
                return Ok(local_fallback_sync_result(err.to_string()));
            }
            return Err(err.to_string());
        }
    };
    let mut synced_ids: Vec<String> = Vec::with_capacity(followed_list.len());
    for manga in &followed_list {
        state
            .db
            .ensure_followed_manga_from_sync(manga, &settings.default_language)
            .map_err(|e| e.to_string())?;
        synced_ids.push(manga.id.clone());
    }
    let synced_follows = followed_list.len() as i32;

    // 2. Reading statuses (/manga/status)
    let statuses = match state.client.get_manga_statuses().await {
        Ok(map) => map,
        Err(err) => {
            if is_mangadex_auth_error(&state.client, &err) {
                return Ok(local_fallback_sync_result(err.to_string()));
            }
            return Err(err.to_string());
        }
    };
    let mut missing_ids = Vec::new();
    for manga_id in statuses.keys() {
        if state
            .db
            .get_manga(manga_id)
            .map_err(|e| e.to_string())?
            .is_none()
        {
            missing_ids.push(manga_id.clone());
        }
    }
    if !missing_ids.is_empty() {
        let hydrated = match state.client.get_manga_batch(&missing_ids).await {
            Ok(list) => list,
            Err(err) => {
                if is_mangadex_auth_error(&state.client, &err) {
                    return Ok(local_fallback_sync_result(err.to_string()));
                }
                return Err(err.to_string());
            }
        };
        for manga in hydrated {
            state.db.upsert_manga(&manga).map_err(|e| e.to_string())?;
        }
    }

    let mut synced_statuses = 0i32;
    for (manga_id, status) in &statuses {
        if state
            .db
            .get_manga(manga_id)
            .map_err(|e| e.to_string())?
            .is_some()
        {
            state
                .db
                .set_manga_reading_status(manga_id, status, Some(&now))
                .map_err(|e| e.to_string())?;
            synced_statuses += 1;
            if !synced_ids.contains(manga_id) {
                synced_ids.push(manga_id.clone());
            }
        }
    }

    // 3. Followed scanlation groups -> user_favorites (category = 'groups')
    let groups = match state.client.get_followed_groups().await {
        Ok(list) => list,
        Err(err) => {
            if is_mangadex_auth_error(&state.client, &err) {
                return Ok(local_fallback_sync_result(err.to_string()));
            }
            return Err(err.to_string());
        }
    };
    let sanitized_groups: Vec<(String, String, Option<String>)> = groups
        .into_iter()
        .map(|g| {
            let safe_website = g
                .website
                .and_then(|w| validate_external_https_url(&w, "group.website").ok());
            (g.id, g.name, safe_website)
        })
        .collect();
    let synced_groups = state
        .db
        .reconcile_mangadex_group_favorites(&sanitized_groups)
        .map_err(|e| e.to_string())?;

    // 4. Optional user ratings (non-fatal)
    let mut synced_ratings = 0i32;
    if !synced_ids.is_empty() {
        match state.client.get_user_ratings(&synced_ids).await {
            Ok(ratings) => {
                for (manga_id, rating) in ratings {
                    if state
                        .db
                        .set_manga_user_score(&manga_id, Some(rating))
                        .is_ok()
                    {
                        synced_ratings += 1;
                    }
                }
            }
            Err(err) => {
                warnings.push(format!("Não foi possível sincronizar notas: {err}"));
            }
        }
    }

    let _ = state.db.set_setting("last_mangadex_profile_sync_at", &now);

    let still_authed = state.client.has_active_auth();
    Ok(ProfileSyncResult {
        sync_state: if still_authed { "mangadex" } else { "local" }.to_string(),
        synced: still_authed,
        username: Some(user.username),
        synced_follows,
        synced_statuses,
        synced_groups,
        synced_ratings,
        warnings,
        synced_at: Some(now),
    })
}

#[tauri::command]
pub fn open_external_url(url: String) -> CommandResult<()> {
    let safe_url = validate_external_https_url(&url, "url")?;
    open_system_browser(&safe_url).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn open_system_browser(url: &str) -> anyhow::Result<()> {
    std::process::Command::new("open").arg(url).spawn()?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn open_system_browser(url: &str) -> anyhow::Result<()> {
    std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn()?;
    Ok(())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_system_browser(url: &str) -> anyhow::Result<()> {
    std::process::Command::new("xdg-open").arg(url).spawn()?;
    Ok(())
}

// ---------- Safe Local Assets & profile-custom/ Storage ----------

fn profile_custom_root(app: &AppHandle) -> CommandResult<PathBuf> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Falha ao resolver app_data_dir: {e}"))?;
    let root = data_dir.join("profile-custom");
    ensure_profile_custom_dirs(&root)?;
    Ok(root)
}

pub fn ensure_profile_custom_dirs(root: &Path) -> Result<(), String> {
    for sub in ["themes", "snippets", "layouts", "assets", "skills"] {
        std::fs::create_dir_all(root.join(sub))
            .map_err(|e| format!("Falha ao criar diretório {sub}: {e}"))?;
    }
    let _ = provision_profile_ai_skill(root);
    Ok(())
}

fn validate_custom_filename(kind: &str, filename: &str) -> Result<(), String> {
    if filename.contains('/') || filename.contains('\\') || filename.contains("..") {
        return Err("Nome de arquivo inválido (path traversal bloqueado)".to_string());
    }
    let expected_ext = match kind {
        "theme" | "snippet" => "css",
        "layout" => "json",
        _ => return Err(format!("Tipo de arquivo customizado inválido: {kind}")),
    };
    let pattern = if expected_ext == "css" {
        r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.css$"
    } else {
        r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.json$"
    };
    let re = Regex::new(pattern).unwrap();
    if !re.is_match(filename) {
        return Err(format!(
            "Nome de arquivo '{filename}' inválido para tipo '{kind}' (use apenas [a-zA-Z0-9._-] e .{expected_ext})"
        ));
    }
    Ok(())
}

fn kind_subdir(kind: &str) -> Result<&'static str, String> {
    match kind {
        "theme" => Ok("themes"),
        "snippet" => Ok("snippets"),
        "layout" => Ok("layouts"),
        "asset" => Ok("assets"),
        _ => Err(format!("Tipo inválido: {kind}")),
    }
}

fn resolve_confined_custom_path(
    root: &Path,
    kind: &str,
    filename: &str,
) -> Result<PathBuf, String> {
    if kind == "asset" {
        let asset_re =
            Regex::new(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}\.(png|jpg|jpeg|webp|gif|avif)$")
                .unwrap();
        if filename.contains("..") || !asset_re.is_match(filename) {
            return Err("Nome de ativo inválido".to_string());
        }
    } else {
        validate_custom_filename(kind, filename)?;
    }

    ensure_profile_custom_dirs(root)?;
    let root_canon = root
        .canonicalize()
        .map_err(|e| format!("Falha ao resolver raiz profile-custom: {e}"))?;
    let target_dir = root_canon.join(kind_subdir(kind)?);
    let target_dir_canon = target_dir
        .canonicalize()
        .map_err(|e| format!("Falha ao resolver subdiretório: {e}"))?;
    if !target_dir_canon.starts_with(&root_canon) {
        return Err("Caminho fora de profile-custom bloqueado".to_string());
    }
    let target = target_dir_canon.join(filename);
    if target.symlink_metadata().is_ok() {
        let target_canon = target.canonicalize().map_err(|_| {
            "Caminho fora de profile-custom bloqueado (symlink inválido)".to_string()
        })?;
        if !target_canon.starts_with(&root_canon) {
            return Err("Caminho fora de profile-custom bloqueado".to_string());
        }
    }
    Ok(target)
}

fn strip_css_comments_respecting_strings(css: &str) -> String {
    let bytes = css.as_bytes();
    let mut out = String::with_capacity(css.len());
    let mut i = 0;
    let mut quote: Option<u8> = None;

    while i < bytes.len() {
        if let Some(q) = quote {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                if let Some(ch) = css[i..].chars().next() {
                    out.push(ch);
                    i += ch.len_utf8();
                }
                if i < bytes.len() {
                    if let Some(ch) = css[i..].chars().next() {
                        out.push(ch);
                        i += ch.len_utf8();
                    }
                }
                continue;
            }
            if bytes[i] == q {
                quote = None;
            }
            if let Some(ch) = css[i..].chars().next() {
                out.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        } else if bytes[i] == b'\'' || bytes[i] == b'"' {
            quote = Some(bytes[i]);
            out.push(bytes[i] as char);
            i += 1;
        } else if bytes[i] == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            if i + 1 < bytes.len() {
                i += 2;
            } else {
                i = bytes.len();
            }
            out.push(' ');
        } else if let Some(ch) = css[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }

    out
}

fn decode_css_escapes(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'\\' {
            if i + 1 >= bytes.len() {
                i += 1;
                continue;
            }
            let next = bytes[i + 1];
            // Line continuations: \\\r\n, \\\n, \\\r, \\\x0c
            if next == b'\r' {
                if i + 2 < bytes.len() && bytes[i + 2] == b'\n' {
                    i += 3;
                } else {
                    i += 2;
                }
                continue;
            }
            if next == b'\n' || next == b'\x0c' {
                i += 2;
                continue;
            }
            // Hex escapes: \[0-9a-fA-F]{1,6}[ \t\r\n\f]?
            if next.is_ascii_hexdigit() {
                let mut hex_end = i + 1;
                while hex_end < bytes.len()
                    && hex_end - (i + 1) < 6
                    && bytes[hex_end].is_ascii_hexdigit()
                {
                    hex_end += 1;
                }
                if let Ok(cp) = u32::from_str_radix(&input[i + 1..hex_end], 16) {
                    let ch = if cp == 0 || cp > 0x10FFFF {
                        '\u{FFFD}'
                    } else {
                        char::from_u32(cp).unwrap_or('\u{FFFD}')
                    };
                    out.push(ch);
                }
                if hex_end < bytes.len() {
                    match bytes[hex_end] {
                        b' ' | b'\t' | b'\n' | b'\x0c' => i = hex_end + 1,
                        b'\r' => {
                            if hex_end + 1 < bytes.len() && bytes[hex_end + 1] == b'\n' {
                                i = hex_end + 2;
                            } else {
                                i = hex_end + 1;
                            }
                        }
                        _ => i = hex_end,
                    }
                } else {
                    i = hex_end;
                }
                continue;
            }
            // Simple backslash escape: \<non-hex, non-newline>
            if let Some(ch) = input[i + 1..].chars().next() {
                out.push(ch);
                i += 1 + ch.len_utf8();
            } else {
                i += 1;
            }
        } else if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }

    out
}

fn check_css_forbidden_tokens(haystack: &str) -> Result<(), String> {
    for forbidden in [
        "@import",
        "@charset",
        "expression(",
        "expression (",
        "behavior:",
        "-moz-binding",
        "javascript:",
        "vbscript:",
        "http://",
        "data:text/html",
        "data:image/svg+xml",
        "file://",
        "</style",
        "<script",
        "<iframe",
    ] {
        if haystack.contains(forbidden) {
            return Err(format!(
                "CSS contém diretiva ou conteúdo bloqueado: {forbidden}"
            ));
        }
    }

    let expr_re = Regex::new(r"(?i)expression\s*\(").unwrap();
    let behavior_re = Regex::new(r"(?i)behavior\s*:").unwrap();
    let moz_re = Regex::new(r"(?i)-moz-binding\s*:").unwrap();
    let script_re = Regex::new(r"(?i)(?:javascript|vbscript)\s*:").unwrap();
    let data_re = Regex::new(r"(?i)data\s*:\s*(?:text/html|image/svg\+xml)").unwrap();
    let proto_rel_url_re = Regex::new(r#"(?i)url\s*\(\s*["']?\s*//"#).unwrap();

    if expr_re.is_match(haystack) {
        return Err("CSS contém diretiva ou conteúdo bloqueado: expression(".to_string());
    }
    if behavior_re.is_match(haystack) {
        return Err("CSS contém diretiva ou conteúdo bloqueado: behavior:".to_string());
    }
    if moz_re.is_match(haystack) {
        return Err("CSS contém diretiva ou conteúdo bloqueado: -moz-binding".to_string());
    }
    if script_re.is_match(haystack) {
        return Err("CSS contém diretiva ou conteúdo bloqueado: script URL".to_string());
    }
    if data_re.is_match(haystack) {
        return Err("CSS contém diretiva ou conteúdo bloqueado: data URI".to_string());
    }
    if proto_rel_url_re.is_match(haystack) {
        return Err("CSS contém URL protocol-relative bloqueada: url(//...)".to_string());
    }

    Ok(())
}

fn split_top_level_css_selectors(selector_list: &str) -> Result<Vec<&str>, String> {
    let bytes = selector_list.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut i = 0usize;

    while i < bytes.len() {
        if let Some(q) = quote {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if bytes[i] == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        match bytes[i] {
            b'\'' | b'"' => quote = Some(bytes[i]),
            b'(' => paren_depth += 1,
            b')' => {
                if paren_depth == 0 {
                    return Err("Parêntese ')' inesperado no seletor CSS".to_string());
                }
                paren_depth -= 1;
            }
            b'[' => bracket_depth += 1,
            b']' => {
                if bracket_depth == 0 {
                    return Err("Colchete ']' inesperado no seletor CSS".to_string());
                }
                bracket_depth -= 1;
            }
            b',' if paren_depth == 0 && bracket_depth == 0 => {
                parts.push(&selector_list[start..i]);
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }

    if quote.is_some() || paren_depth != 0 || bracket_depth != 0 {
        return Err("Seletor CSS malformado (delimitador não fechado)".to_string());
    }
    parts.push(&selector_list[start..]);
    Ok(parts)
}

fn is_scoped_mangaba_selector(sel: &str) -> bool {
    const ROOT_PREFIX: &str = ".mangaba-profile-root";
    let candidate = sel
        .strip_prefix(".dark ")
        .or_else(|| sel.strip_prefix(".light "))
        .map(str::trim_start)
        .unwrap_or(sel);
    if !candidate.starts_with(ROOT_PREFIX) {
        return false;
    }
    let rest = &candidate[ROOT_PREFIX.len()..];
    match rest.chars().next() {
        None => true,
        Some(c) => !(c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '\\'),
    }
}

fn validate_css_declaration_block(body: &str) -> Result<(), String> {
    let bytes = body.as_bytes();
    let mut i = 0usize;
    let mut quote: Option<u8> = None;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    let mut stmt_start = 0usize;

    while i < bytes.len() {
        if let Some(q) = quote {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if bytes[i] == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        match bytes[i] {
            b'\'' | b'"' => {
                quote = Some(bytes[i]);
                i += 1;
            }
            b'(' => {
                paren_depth += 1;
                i += 1;
            }
            b')' => {
                if paren_depth == 0 {
                    return Err("Parêntese ')' inesperado no bloco CSS".to_string());
                }
                paren_depth -= 1;
                i += 1;
            }
            b'[' => {
                bracket_depth += 1;
                i += 1;
            }
            b']' => {
                if bracket_depth == 0 {
                    return Err("Colchete ']' inesperado no bloco CSS".to_string());
                }
                bracket_depth -= 1;
                i += 1;
            }
            b';' if paren_depth == 0 && bracket_depth == 0 => {
                i += 1;
                stmt_start = i;
            }
            b'{' if paren_depth == 0 && bracket_depth == 0 => {
                // Nested rule inside a style rule (CSS Nesting): validate nested selector/at-rule
                let nested_prelude = body[stmt_start..i].trim();
                let (nested_body, next_idx) = extract_brace_block(body, i)?;
                if nested_prelude.starts_with('@') {
                    validate_at_rule(nested_prelude, nested_body, false)?;
                } else {
                    for part in split_top_level_css_selectors(nested_prelude)? {
                        let s = part.trim();
                        if s.is_empty() || (!s.starts_with('&') && !is_scoped_mangaba_selector(s)) {
                            return Err(format!(
                                "Seletor CSS aninhado não permitido fora de .mangaba-profile-root: '{s}'"
                            ));
                        }
                    }
                    validate_css_declaration_block(nested_body)?;
                }
                i = next_idx;
                stmt_start = i;
            }
            b'}' if paren_depth == 0 && bracket_depth == 0 => {
                return Err("Chave '}' inesperada no bloco CSS".to_string());
            }
            _ => {
                i += 1;
            }
        }
    }

    if quote.is_some() || paren_depth != 0 || bracket_depth != 0 {
        return Err("Bloco CSS malformado (string ou delimitador não fechado)".to_string());
    }
    Ok(())
}

fn extract_brace_block(input: &str, open_brace_idx: usize) -> Result<(&str, usize), String> {
    let bytes = input.as_bytes();
    let mut depth = 0usize;
    let mut quote: Option<u8> = None;
    let mut i = open_brace_idx;

    while i < bytes.len() {
        if let Some(q) = quote {
            if bytes[i] == b'\\' && i + 1 < bytes.len() {
                i += 2;
                continue;
            }
            if bytes[i] == q {
                quote = None;
            }
            i += 1;
            continue;
        }
        match bytes[i] {
            b'\'' | b'"' => quote = Some(bytes[i]),
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok((&input[open_brace_idx + 1..i], i + 1));
                }
            }
            _ => {}
        }
        i += 1;
    }

    Err("Bloco CSS '{' não fechado".to_string())
}

fn validate_at_rule(prelude: &str, body: &str, in_keyframes: bool) -> Result<(), String> {
    if in_keyframes {
        return Err("Regra '@' aninhada não permitida dentro de @keyframes".to_string());
    }
    let keyword_end = prelude
        .find(|c: char| c.is_whitespace() || c == '(')
        .unwrap_or(prelude.len());
    let keyword = prelude[..keyword_end].to_ascii_lowercase();
    let rest = prelude[keyword_end..].trim();
    if rest.is_empty() {
        return Err(format!("Regra CSS '{keyword}' sem condição/nome"));
    }

    match keyword.as_str() {
        "@media" | "@supports" | "@container" => validate_css_rule_list(body, false),
        "@keyframes" | "@-webkit-keyframes" => validate_css_rule_list(body, true),
        _ => Err(format!("Diretiva CSS '{keyword}' não permitida")),
    }
}

fn validate_css_rule_list(css: &str, in_keyframes: bool) -> Result<(), String> {
    let bytes = css.as_bytes();
    let mut i = 0usize;
    let keyframe_pct_re = Regex::new(r"^(?:from|to|\d+(?:\.\d+)?%)$").unwrap();

    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b';') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }

        // Scan prelude until top-level '{' (or ';' / '}' error)
        let prelude_start = i;
        let mut paren_depth = 0usize;
        let mut bracket_depth = 0usize;
        let mut quote: Option<u8> = None;
        let mut found_open_brace: Option<usize> = None;

        while i < bytes.len() {
            if let Some(q) = quote {
                if bytes[i] == b'\\' && i + 1 < bytes.len() {
                    i += 2;
                    continue;
                }
                if bytes[i] == q {
                    quote = None;
                }
                i += 1;
                continue;
            }
            match bytes[i] {
                b'\'' | b'"' => quote = Some(bytes[i]),
                b'(' => paren_depth += 1,
                b')' => {
                    if paren_depth == 0 {
                        return Err("Parêntese ')' inesperado no CSS".to_string());
                    }
                    paren_depth -= 1;
                }
                b'[' => bracket_depth += 1,
                b']' => {
                    if bracket_depth == 0 {
                        return Err("Colchete ']' inesperado no CSS".to_string());
                    }
                    bracket_depth -= 1;
                }
                b'{' if paren_depth == 0 && bracket_depth == 0 => {
                    found_open_brace = Some(i);
                    break;
                }
                b';' if paren_depth == 0 && bracket_depth == 0 => {
                    let stmt = css[prelude_start..i].trim();
                    return Err(format!(
                        "Declaração ou diretiva CSS fora de bloco: '{stmt}'"
                    ));
                }
                b'}' if paren_depth == 0 && bracket_depth == 0 => {
                    return Err("Chave '}' inesperada no CSS".to_string());
                }
                _ => {}
            }
            i += 1;
        }

        if quote.is_some() || paren_depth != 0 || bracket_depth != 0 {
            return Err("Sintaxe CSS malformada (delimitador não fechado)".to_string());
        }

        let Some(open_idx) = found_open_brace else {
            let trailing = css[prelude_start..].trim();
            if !trailing.is_empty() {
                return Err(format!(
                    "Regra CSS incompleta sem bloco '{{}}': '{trailing}'"
                ));
            }
            break;
        };

        let prelude = css[prelude_start..open_idx].trim();
        let (body, next_idx) = extract_brace_block(css, open_idx)?;
        i = next_idx;

        if prelude.is_empty() {
            return Err("Regra CSS sem seletor não permitida".to_string());
        }

        if prelude.starts_with('@') {
            validate_at_rule(prelude, body, in_keyframes)?;
        } else if in_keyframes {
            for part in split_top_level_css_selectors(prelude)? {
                let kf = part.trim().to_ascii_lowercase();
                if !keyframe_pct_re.is_match(&kf) {
                    return Err(format!("Seletor de @keyframes inválido: '{part}'"));
                }
            }
            validate_css_declaration_block(body)?;
        } else {
            for part in split_top_level_css_selectors(prelude)? {
                let sel = part.trim();
                if sel.is_empty() || !is_scoped_mangaba_selector(sel) {
                    return Err(format!(
                        "Seletor CSS deve iniciar com .mangaba-profile-root: '{sel}'"
                    ));
                }
            }
            validate_css_declaration_block(body)?;
        }
    }

    Ok(())
}

pub fn sanitize_and_validate_css(css: &str) -> Result<String, String> {
    if css.len() > MAX_CUSTOM_TEXT_BYTES {
        return Err("Arquivo CSS excede o limite de 512 KB".to_string());
    }

    let comment_stripped = strip_css_comments_respecting_strings(css);
    let comment_re = Regex::new(r"(?s)/\*.*?\*/").unwrap();
    let scan_stripped = comment_re.replace_all(css, "");

    let lower_raw = css.to_ascii_lowercase();
    let lower_scan_stripped = scan_stripped.to_ascii_lowercase();
    let lower_decoded_raw = decode_css_escapes(css).to_ascii_lowercase();
    let lower_decoded_stripped = decode_css_escapes(&scan_stripped).to_ascii_lowercase();

    for haystack in [
        &lower_raw,
        &lower_scan_stripped,
        &lower_decoded_raw,
        &lower_decoded_stripped,
    ] {
        check_css_forbidden_tokens(haystack)?;
    }

    validate_css_rule_list(&comment_stripped, false)?;

    Ok(comment_stripped)
}

fn validate_layout_slot_item(slot: &Value) -> Result<(), String> {
    let slot_obj = slot
        .as_object()
        .ok_or_else(|| "Cada slot do layout deve ser um objeto".to_string())?;
    let slot_type = slot_obj
        .get("type")
        .or_else(|| slot_obj.get("kind"))
        .and_then(|v| v.as_str());

    if let Some(slot_type) = slot_type {
        if !matches!(
            slot_type,
            "profileBlock"
                | "sidebarWidget"
                | "callout"
                | "highlightList"
                | "decorativeImage"
                | "divider"
                | "widget"
                | "blockRef"
                | "block"
        ) {
            return Err(format!("Tipo de slot de layout não permitido: {slot_type}"));
        }

        if slot_type == "block" {
            if let Some(block_val) = slot_obj.get("block") {
                let block_obj = block_val
                    .as_object()
                    .ok_or_else(|| "layout.slots.block deve ser um objeto".to_string())?;
                let btype = block_obj
                    .get("type")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                if !matches!(
                    btype,
                    "about"
                        | "mangaGrid"
                        | "stats"
                        | "favorites"
                        | "callout"
                        | "highlightList"
                        | "decorativeImage"
                        | "divider"
                ) {
                    return Err(format!("Tipo de bloco em layout não permitido: {btype}"));
                }
                if btype == "decorativeImage" {
                    if let Some(src_val) = block_obj.get("src") {
                        match src_val {
                            Value::Null => {}
                            Value::String(src) => {
                                if !src.trim().is_empty() {
                                    validate_image_ref(src, "layout.decorativeImage.src")?;
                                }
                            }
                            _ => {
                                return Err(
                                    "layout.decorativeImage.src deve ser string ou null".to_string()
                                )
                            }
                        }
                    }
                }
                if btype == "callout" {
                    for k in ["markdown", "body"] {
                        if let Some(Value::String(md)) = block_obj.get(k) {
                            reject_dangerous_markdown(md, "layout.callout.markdown")?;
                        }
                    }
                }
            }
        }

        if slot_type == "decorativeImage" {
            if let Some(src_val) = slot_obj.get("src") {
                match src_val {
                    Value::Null => {}
                    Value::String(src) => {
                        if !src.trim().is_empty() {
                            validate_image_ref(src, "layout.decorativeImage.src")?;
                        }
                    }
                    _ => {
                        return Err(
                            "layout.decorativeImage.src deve ser string ou null".to_string()
                        )
                    }
                }
            }
        }

        if slot_type == "callout" {
            for k in ["markdown", "body"] {
                if let Some(Value::String(md)) = slot_obj.get(k) {
                    reject_dangerous_markdown(md, "layout.callout.markdown")?;
                }
            }
        }
    }

    Ok(())
}

pub fn validate_layout_json(raw: &str) -> Result<String, String> {
    if raw.len() > MAX_CUSTOM_TEXT_BYTES {
        return Err("Arquivo de layout excede o limite de 512 KB".to_string());
    }
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("Layout JSON inválido: {e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "Layout deve ser um objeto JSON".to_string())?;

    let has_columns_num = obj.contains_key("columns");
    let has_grid_cols = obj
        .get("grid")
        .and_then(|g| g.as_object())
        .and_then(|g| g.get("columns"))
        .is_some();

    if !has_columns_num && !has_grid_cols {
        return Err("Layout deve declarar 'columns' ou 'grid.columns'".to_string());
    }

    if let Some(cols_val) = obj.get("columns") {
        let cols = cols_val
            .as_u64()
            .ok_or_else(|| "layout.columns deve ser um inteiro entre 1 e 6".to_string())?;
        if !(1..=6).contains(&cols) {
            return Err("layout.columns deve estar entre 1 e 6".to_string());
        }
    }

    if let Some(grid_obj) = obj.get("grid").and_then(|v| v.as_object()) {
        if let Some(grid_cols_val) = grid_obj.get("columns") {
            let grid_cols = grid_cols_val
                .as_array()
                .ok_or_else(|| "layout.grid.columns deve ser um array".to_string())?;
            if !(1..=6).contains(&grid_cols.len()) {
                return Err("layout.grid.columns deve conter entre 1 e 6 colunas".to_string());
            }
        }
    }

    if let Some(chrome_obj) = obj.get("chrome").and_then(|v| v.as_object()) {
        if let Some(links_val) = chrome_obj.get("toolbarLinks") {
            let links = links_val
                .as_array()
                .ok_or_else(|| "layout.chrome.toolbarLinks deve ser um array".to_string())?;
            let anchor_re = Regex::new(r"^#[a-zA-Z0-9_-]{1,64}$").unwrap();
            let block_id_re = Regex::new(r"^[a-zA-Z0-9_-]{1,64}$").unwrap();
            for link in links {
                let link_obj = link
                    .as_object()
                    .ok_or_else(|| "Cada item de toolbarLinks deve ser um objeto".to_string())?;
                let label = link_obj
                    .get("label")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "toolbarLinks[].label deve ser uma string".to_string())?;
                reject_dangerous_markup(label, "layout.chrome.toolbarLinks[].label")?;

                if let Some(target_block_id) = link_obj.get("targetBlockId") {
                    if !target_block_id.is_null() {
                        let s = target_block_id
                            .as_str()
                            .ok_or_else(|| "toolbarLinks[].targetBlockId inválido".to_string())?;
                        if !block_id_re.is_match(s.trim()) {
                            return Err(format!("toolbarLinks[].targetBlockId inválido: {s}"));
                        }
                    }
                }

                for key in ["url", "href", "target"] {
                    if let Some(cand) = link_obj.get(key) {
                        if !cand.is_null() {
                            let s = cand
                                .as_str()
                                .ok_or_else(|| format!("toolbarLinks[].{key} deve ser string"))?
                                .trim();
                            if !anchor_re.is_match(s) {
                                validate_external_https_url(s, "layout.chrome.toolbarLinks")?;
                            }
                        }
                    }
                }
            }
        }
    }

    if let Some(slots_val) = obj.get("slots") {
        match slots_val {
            Value::Array(slots) => {
                for slot in slots {
                    validate_layout_slot_item(slot)?;
                }
            }
            Value::Object(slots_map) => {
                for col_slots in slots_map.values() {
                    let arr = col_slots.as_array().ok_or_else(|| {
                        "Cada coluna em layout.slots deve ser um array de itens".to_string()
                    })?;
                    for slot in arr {
                        validate_layout_slot_item(slot)?;
                    }
                }
            }
            _ => return Err("layout.slots deve ser um array ou objeto de colunas".to_string()),
        }
    }

    scan_json_strings_for_safety(&val)?;
    Ok(raw.to_string())
}

fn scan_json_strings_for_safety(val: &Value) -> Result<(), String> {
    match val {
        Value::String(s) => {
            reject_dangerous_markup(s, "layout")?;
            if let Some(reason) = has_unsafe_protocol_relative_or_scheme(s) {
                return Err(format!(
                    "Layout bloqueia URLs inseguras ({reason}); use https://"
                ));
            }
            Ok(())
        }
        Value::Array(arr) => {
            for item in arr {
                scan_json_strings_for_safety(item)?;
            }
            Ok(())
        }
        Value::Object(map) => {
            if let Some(slot_type) = map
                .get("type")
                .or_else(|| map.get("kind"))
                .and_then(|v| v.as_str())
            {
                if slot_type == "decorativeImage" {
                    if let Some(Value::String(src)) = map.get("src") {
                        if !src.trim().is_empty() {
                            validate_image_ref(src, "layout.decorativeImage.src")?;
                        }
                    }
                }
            }
            for v in map.values() {
                scan_json_strings_for_safety(v)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

pub fn detect_and_verify_image_magic(
    ext: &str,
    bytes: &[u8],
) -> Result<(&'static str, &'static str), String> {
    if bytes.is_empty() {
        return Err("Arquivo de imagem vazio".to_string());
    }
    if bytes.len() > MAX_PROFILE_IMAGE_BYTES {
        return Err("Imagem excede o limite de 5 MB".to_string());
    }

    // Explicitly block SVG / HTML payloads disguised with raster extensions
    let prefix = std::str::from_utf8(&bytes[..bytes.len().min(256)])
        .unwrap_or("")
        .trim_start_matches('\u{feff}')
        .trim_start()
        .to_ascii_lowercase();
    if prefix.starts_with("<svg")
        || prefix.starts_with("<?xml")
        || prefix.starts_with("<html")
        || prefix.starts_with("<!doctype")
    {
        return Err("Arquivos SVG/HTML não são permitidos como imagem de perfil".to_string());
    }

    let normalized_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    match normalized_ext.as_str() {
        "png" => {
            if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
                Ok(("png", "image/png"))
            } else {
                Err("Assinatura PNG inválida (magic bytes não conferem)".to_string())
            }
        }
        "jpg" | "jpeg" => {
            if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
                Ok(("jpg", "image/jpeg"))
            } else {
                Err("Assinatura JPEG inválida (magic bytes não conferem)".to_string())
            }
        }
        "gif" => {
            if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
                Ok(("gif", "image/gif"))
            } else {
                Err("Assinatura GIF inválida (magic bytes não conferem)".to_string())
            }
        }
        "webp" => {
            if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
                Ok(("webp", "image/webp"))
            } else {
                Err("Assinatura WebP inválida (magic bytes não conferem)".to_string())
            }
        }
        "avif" => {
            if bytes.len() >= 12
                && &bytes[4..8] == b"ftyp"
                && (&bytes[8..12] == b"avif"
                    || &bytes[8..12] == b"avis"
                    || &bytes[8..12] == b"mif1")
            {
                Ok(("avif", "image/avif"))
            } else {
                Err("Assinatura AVIF inválida (magic bytes não conferem)".to_string())
            }
        }
        other => Err(format!(
            "Extensão de imagem não permitida: '{other}' (use png, jpg, jpeg, webp, gif ou avif)"
        )),
    }
}

pub fn import_profile_image_bytes(
    custom_root: &Path,
    bytes: &[u8],
    orig_filename: &str,
) -> Result<ProfileAssetRef, String> {
    let ext = Path::new(orig_filename)
        .extension()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Imagem sem extensão válida".to_string())?;
    let (canonical_ext, mime_type) = detect_and_verify_image_magic(ext, bytes)?;

    ensure_profile_custom_dirs(custom_root)?;
    let stored_filename = format!("{}.{canonical_ext}", uuid::Uuid::new_v4());
    let dest = resolve_confined_custom_path(custom_root, "asset", &stored_filename)?;
    std::fs::write(&dest, bytes)
        .map_err(|e| format!("Falha ao salvar imagem em profile-custom/assets: {e}"))?;

    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    let data_url = format!("data:{mime_type};base64,{b64}");

    Ok(ProfileAssetRef {
        filename: stored_filename.clone(),
        relative_path: format!("profile-custom/assets/{stored_filename}"),
        local_path: dest.to_string_lossy().to_string(),
        mime_type: mime_type.to_string(),
        size_bytes: bytes.len() as u64,
        data_url,
    })
}

pub fn decode_profile_image_base64(b64_raw: &str) -> Result<Vec<u8>, String> {
    let lower = b64_raw.trim().to_ascii_lowercase();
    if lower.contains("image/svg+xml") || lower.contains("text/html") {
        return Err("Formato SVG/HTML bloqueado".to_string());
    }
    let cleaned_b64 = if let Some(idx) = b64_raw.find(";base64,") {
        b64_raw[idx + ";base64,".len()..].trim()
    } else {
        b64_raw.trim()
    };
    if cleaned_b64.len() > (MAX_PROFILE_IMAGE_BYTES * 4 / 3) + 64 {
        return Err("Imagem excede o limite de 5 MB".to_string());
    }
    base64::engine::general_purpose::STANDARD
        .decode(cleaned_b64)
        .map_err(|e| format!("Base64 de imagem inválido: {e}"))
}

#[tauri::command]
pub async fn import_profile_image(
    app: AppHandle,
    file_path: Option<String>,
    bytes_base64: Option<String>,
    filename: Option<String>,
) -> CommandResult<ProfileAssetRef> {
    let custom_root = profile_custom_root(&app)?;

    let (bytes, orig_name) = if let Some(b64_raw) = bytes_base64 {
        let decoded = decode_profile_image_base64(&b64_raw)?;
        let fname = filename.ok_or_else(|| "filename obrigatório ao enviar bytes".to_string())?;
        (decoded, fname)
    } else if let Some(path_str) = file_path {
        let path = Path::new(&path_str);
        let meta = std::fs::metadata(path)
            .map_err(|e| format!("Não foi possível ler metadados da imagem: {e}"))?;
        if meta.len() > MAX_PROFILE_IMAGE_BYTES as u64 {
            return Err("Imagem excede o limite de 5 MB".to_string());
        }
        let bytes =
            std::fs::read(path).map_err(|e| format!("Falha ao ler arquivo de imagem: {e}"))?;
        let fname = filename.unwrap_or_else(|| {
            path.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("image")
                .to_string()
        });
        (bytes, fname)
    } else {
        let picked = rfd::AsyncFileDialog::new()
            .add_filter("Imagens", &["png", "jpg", "jpeg", "webp", "gif", "avif"])
            .pick_file()
            .await
            .ok_or_else(|| "Seleção cancelada".to_string())?;
        let fname = picked.file_name();
        let bytes = picked.read().await;
        (bytes, fname)
    };

    import_profile_image_bytes(&custom_root, &bytes, &orig_name)
}

pub fn list_custom_files_in_root(root: &Path) -> Result<CustomFilesCatalog, String> {
    ensure_profile_custom_dirs(root)?;
    let collect_kind = |kind: &str, subdir: &str| -> Result<Vec<CustomFileEntry>, String> {
        let dir = root.join(subdir);
        let mut out = Vec::new();
        let entries =
            std::fs::read_dir(&dir).map_err(|e| format!("Falha ao listar {subdir}: {e}"))?;
        for entry in entries.flatten() {
            if entry.file_type().map(|ft| ft.is_symlink()).unwrap_or(false) {
                continue;
            }
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if kind != "asset" && validate_custom_filename(kind, name).is_err() {
                continue;
            }
            let meta = entry
                .metadata()
                .map_err(|e| format!("Falha ao ler metadados de {name}: {e}"))?;
            let modified = meta
                .modified()
                .ok()
                .map(|t| DateTime::<Utc>::from(t).to_rfc3339())
                .unwrap_or_else(|| Utc::now().to_rfc3339());
            out.push(CustomFileEntry {
                kind: kind.to_string(),
                filename: name.to_string(),
                relative_path: format!("profile-custom/{subdir}/{name}"),
                size_bytes: meta.len(),
                updated_at: modified,
            });
        }
        out.sort_by(|a, b| a.filename.cmp(&b.filename));
        Ok(out)
    };

    let skill_info = provision_profile_ai_skill(root)?;

    Ok(CustomFilesCatalog {
        root_dir: root.to_string_lossy().to_string(),
        skill_path: Some(skill_info.skill_path),
        temp_skill_path: Some(skill_info.temp_skill_path),
        themes: collect_kind("theme", "themes")?,
        snippets: collect_kind("snippet", "snippets")?,
        layouts: collect_kind("layout", "layouts")?,
        assets: collect_kind("asset", "assets")?,
    })
}

pub fn read_custom_file_in_root(root: &Path, kind: &str, filename: &str) -> Result<String, String> {
    if kind == "asset" {
        return Err("Ativos binários não podem ser lidos como texto".to_string());
    }
    let path = resolve_confined_custom_path(root, kind, filename)?;
    std::fs::read_to_string(&path)
        .map_err(|e| format!("Falha ao ler arquivo customizado '{filename}': {e}"))
}

pub fn save_custom_file_in_root(
    root: &Path,
    kind: &str,
    filename: &str,
    content: &str,
) -> Result<CustomFileEntry, String> {
    if kind == "asset" {
        return Err("Use import_profile_image para salvar ativos de imagem".to_string());
    }
    let validated = match kind {
        "theme" | "snippet" => sanitize_and_validate_css(content)?,
        "layout" => validate_layout_json(content)?,
        _ => return Err(format!("Tipo inválido: {kind}")),
    };
    let path = resolve_confined_custom_path(root, kind, filename)?;
    std::fs::write(&path, validated.as_bytes())
        .map_err(|e| format!("Falha ao gravar arquivo '{filename}': {e}"))?;
    let meta = std::fs::metadata(&path)
        .map_err(|e| format!("Falha ao ler metadados de '{filename}': {e}"))?;
    let subdir = kind_subdir(kind)?;
    Ok(CustomFileEntry {
        kind: kind.to_string(),
        filename: filename.to_string(),
        relative_path: format!("profile-custom/{subdir}/{filename}"),
        size_bytes: meta.len(),
        updated_at: Utc::now().to_rfc3339(),
    })
}

pub fn delete_custom_file_in_root(root: &Path, kind: &str, filename: &str) -> Result<(), String> {
    let path = resolve_confined_custom_path(root, kind, filename)?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("Falha ao remover '{filename}': {e}"))?;
    }
    Ok(())
}

pub fn install_miel_preset_in_root(root: &Path) -> Result<CustomFilesCatalog, String> {
    save_custom_file_in_root(root, "theme", "miel-retro.css", MIEL_RETRO_THEME_CSS)?;
    save_custom_file_in_root(
        root,
        "snippet",
        "translucent-glass.css",
        TRANSLUCENT_GLASS_SNIPPET_CSS,
    )?;
    save_custom_file_in_root(
        root,
        "snippet",
        "miel-translucent-snippet.css",
        TRANSLUCENT_GLASS_SNIPPET_CSS,
    )?;
    save_custom_file_in_root(root, "layout", "miel-3col.json", MIEL_3COL_LAYOUT_JSON)?;
    save_custom_file_in_root(
        root,
        "layout",
        "miel-3col-layout.json",
        MIEL_3COL_DECLARATIVE_LAYOUT_JSON,
    )?;
    list_custom_files_in_root(root)
}

#[tauri::command]
pub fn list_profile_custom_files(app: AppHandle) -> CommandResult<CustomFilesCatalog> {
    let root = profile_custom_root(&app)?;
    list_custom_files_in_root(&root)
}

#[tauri::command]
pub fn read_profile_custom_file(
    app: AppHandle,
    kind: String,
    filename: String,
) -> CommandResult<String> {
    let root = profile_custom_root(&app)?;
    read_custom_file_in_root(&root, &kind, &filename)
}

#[tauri::command]
pub fn save_profile_custom_file(
    app: AppHandle,
    kind: String,
    filename: String,
    content: String,
) -> CommandResult<CustomFileEntry> {
    let root = profile_custom_root(&app)?;
    save_custom_file_in_root(&root, &kind, &filename, &content)
}

#[tauri::command]
pub fn delete_profile_custom_file(
    app: AppHandle,
    kind: String,
    filename: String,
) -> CommandResult<()> {
    let root = profile_custom_root(&app)?;
    delete_custom_file_in_root(&root, &kind, &filename)
}

#[tauri::command]
pub fn install_miel_preset(app: AppHandle) -> CommandResult<CustomFilesCatalog> {
    let root = profile_custom_root(&app)?;
    install_miel_preset_in_root(&root)
}

pub const MANGABA_PROFILE_SKILL_MD: &str = r##"---
name: mangaba-profile-customizer
description: Customizes the open-source Mangaba desktop reader user profile using Schema v2 JSON, scoped CSS themes/snippets under .mangaba-profile-root, and declarative multi-column layouts (including miel.zip 3-column retro window chrome) with WCAG AA contrast and R4 security enforcement.
---

# Mangaba Profile Customizer Skill (`mangaba-profile-customizer`)

Mangaba is an open-source, local-first desktop manga reader. Instead of bundling a proprietary AI service inside the app, Mangaba exports this `SKILL.md` to your local temporary directory (`<temp_dir>/mangaba-skills/mangaba-profile-customizer/SKILL.md`) and `<app_data_dir>/profile-custom/skills/mangaba-profile-customizer/SKILL.md` so you can use **your own AI assistant** (Claude Code, Antigravity, Cursor, Codex, ChatGPT, Gemini, or local LLMs) to design themes, CSS snippets, and layouts.

## 1. Local Customization Directory Structure (`profile-custom/`)

Mangaba loads user customization files from `<app_data_dir>/profile-custom/`:
- `profile-custom/themes/<name>.css` — Primary scoped CSS theme (`customization.activeTheme`).
- `profile-custom/snippets/<name>.css` — Stackable CSS snippets (`customization.activeSnippets`).
- `profile-custom/layouts/<name>.json` — Declarative multi-column layout (`customization.activeLayout`, e.g. `miel-3col.json`).
- `profile-custom/assets/<name>.(png|jpg|jpeg|webp|gif|avif)` — Validated raster images (<= 5 MB, magic-byte verified).
- `profile-custom/skills/mangaba-profile-customizer/SKILL.md` — Copy of this skill inside the app data folder.

## 2. Mandatory Security (R4) & Accessibility (WCAG AA) Rules

1. **CSS Scoping**: Every CSS selector MUST be scoped under `.mangaba-profile-root` (or `.dark .mangaba-profile-root`). Unscoped selectors (`body`, `:root`, `*`, `.other`) are rejected.
2. **Forbidden CSS Constructs**: NEVER use `@import`, `@charset`, `@font-face`, `expression()`, `javascript:`, `vbscript:`, `behavior:`, `-moz-binding`, `http://`, `file://`, `//`, `data:text/html`, or `data:image/svg+xml`.
3. **WCAG AA Contrast**: Always maintain **WCAG AA** contrast ratios (>= `4.5:1` for normal body text and >= `3.0:1` for large text) between `--profile-text` and `--profile-surface` composited over `--profile-bg` in both light and dark modes.
4. **Reduced Motion**: Respect `@media (prefers-reduced-motion: reduce)` by disabling `backdrop-filter`, transitions, and animations.
5. **Safe Markdown & URLs**: Profile markdown and links only allow safe `https://` URLs and raster assets. Never output `<script>`, `<iframe>`, `<svg>`, or inline event handlers (`onload=`, `onerror=`).

## 3. Scoped CSS Custom Properties (`.mangaba-profile-root`)

Define or override these variables inside `.mangaba-profile-root` (and `.dark .mangaba-profile-root`):
- `--profile-bg`: Base page background color (e.g. `#eef4ec` light / `#141915` dark)
- `--profile-surface`: Translucent card surface color (e.g. `rgba(255, 255, 255, 0.88)`)
- `--profile-surface-alt`: Secondary surface color for toolbars/address bars
- `--profile-surface-alpha`: Numeric surface opacity (`0.0` to `1.0`)
- `--profile-glass-blur`: Backdrop blur radius for glass cards (e.g. `8px`)
- `--profile-border`: Card and window border color (e.g. `#b5c3b6`)
- `--profile-text`: Primary text color (must pass **WCAG AA** >= 4.5:1 against `--profile-surface`)
- `--profile-text-muted`: Muted secondary text color
- `--profile-accent`: Hex accent color `#rrggbb` (e.g. `#4e7454`)
- `--profile-highlight-bg`: Highlight pill background color
- `--profile-radius`: Border radius (`6px`, `12px`, `16px`)
- `--profile-font`: Font stack (`var(--font-sans)` or `var(--font-serif)`)
- `--profile-gap`: Grid gap between columns and blocks (`14px`)

## 4. Profile Schema v2 (`schemaVersion: 2`)

- `schemaVersion`: `2`
- `theme`:
  - `accent`: Hex `#rrggbb`
  - `mode`: `"light"` | `"dark"` | `"auto"`
  - `radius`: `"sm"` | `"md"` | `"lg"`
  - `font`: `"sans"` | `"serif"`
  - `background`: `{ "type": "color" | "gradient" | "image", "value": "#eef4ec", "image": null, "overlay": 0.45, "blur": 6 }`
- `banner`: `{ "type": "gradient" | "image" | "cover-blur", "src": null, "position": "center 30%" }`
- `avatar`: `{ "src": null, "fallback": "initials" }`
- `sidebar`: `["status", "achievements", "links"]`
- `blocks`: Array of blocks (`about`, `mangaGrid`, `stats`, `favorites`, `callout`, `highlightList`, `decorativeImage`, `divider`).
  - `mangaGrid.limit`: `1..20`, `mangaGrid.columns`: `2..6`, global visible items <= `60`.
- `customization`: `{ "activeTheme": "ai-sage-glass.css", "activeSnippets": ["translucent-glass.css"], "activeLayout": "miel-3col.json" }`

## 5. Declarative Multi-Column Layout JSON (`miel-3col.json`)

Layouts in `profile-custom/layouts/*.json` can define a 1–3 column grid and optional retro window chrome (`miel.zip` style):
```json
{
  "schemaVersion": 1,
  "id": "miel-3col",
  "name": "Janela Retrô 3 Colunas (estilo miel.zip)",
  "chrome": {
    "type": "retro-window",
    "title": "miel.zip",
    "addressPrefix": "disk (D):",
    "showHandleInAddress": true,
    "toolbarLinks": [
      { "label": "sobre", "targetBlockId": "about" },
      { "label": "lendo", "targetBlockId": "reading" },
      { "label": "stats", "targetBlockId": "stats" },
      { "label": "favs", "targetBlockId": "favorites" }
    ]
  },
  "grid": {
    "columns": [
      { "id": "left", "width": "260px", "surface": "tinted" },
      { "id": "center", "width": "1.35fr", "surface": "clear" },
      { "id": "right", "width": "1fr", "surface": "clear" }
    ],
    "collapseBreakpointPx": 900
  },
  "slots": {
    "left": [
      { "kind": "widget", "widget": "avatar" },
      { "kind": "widget", "widget": "identity", "header": "SOBRE MIM !" },
      { "kind": "widget", "widget": "achievements", "header": "CONQUISTAS" }
    ],
    "center": [
      { "kind": "blockRef", "blockId": "about" },
      { "kind": "widget", "widget": "banner" },
      { "kind": "blockRef", "blockId": "reading" }
    ],
    "right": [
      { "kind": "blockRef", "blockId": "stats" },
      { "kind": "blockRef", "blockId": "favorites" }
    ]
  }
}
```

## 6. Output Format for Pasting Back into Mangaba

When generating a customization bundle for the user to paste into Mangaba's **"Usar sua própria IA (Skill Local)"** modal, output a single valid JSON object in this format:

```json
{
  "summary": "Tema translúcido sálvia suave com janela em 3 colunas e contraste AA garantido.",
  "themePatch": {
    "accent": "#4e7454",
    "mode": "light",
    "radius": "sm",
    "font": "sans",
    "background": {
      "type": "color",
      "value": "#eef4ec",
      "image": null,
      "overlay": 0.45,
      "blur": 6
    }
  },
  "cssTheme": {
    "filename": "ai-sage-glass.css",
    "content": ".mangaba-profile-root { --profile-bg: #eef4ec; --profile-surface: rgba(255, 255, 255, 0.88); --profile-text: #1c241d; --profile-accent: #4e7454; --profile-glass-blur: 8px; }\n.mangaba-profile-root .profile-card { border: 1px solid #b5c3b6; background: var(--profile-surface); backdrop-filter: blur(var(--profile-glass-blur)); }"
  },
  "layoutFilename": "miel-3col.json"
}
```
"##;

pub fn temp_profile_ai_skill_path() -> PathBuf {
    std::env::temp_dir()
        .join("mangaba-skills")
        .join("mangaba-profile-customizer")
        .join("SKILL.md")
}

pub fn custom_profile_ai_skill_path(custom_root: &Path) -> PathBuf {
    custom_root
        .join("skills")
        .join("mangaba-profile-customizer")
        .join("SKILL.md")
}

fn write_skill_file_atomically(path: &Path, content: &str) -> Result<(), String> {
    if let Ok(existing) = std::fs::read_to_string(path) {
        if existing == content {
            return Ok(());
        }
    }
    let parent = path
        .parent()
        .ok_or_else(|| "Caminho de skill inválido".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("Falha ao criar diretório da skill: {e}"))?;
    let tmp_path = parent.join(format!(".SKILL.md.tmp.{}", uuid::Uuid::new_v4()));
    std::fs::write(&tmp_path, content.as_bytes())
        .map_err(|e| format!("Falha ao gravar arquivo temporário da skill: {e}"))?;
    std::fs::rename(&tmp_path, path).map_err(|e| format!("Falha ao publicar SKILL.md: {e}"))?;
    Ok(())
}

pub fn provision_profile_ai_skill(custom_root: &Path) -> Result<ProfileAiSkillInfo, String> {
    let temp_skill = temp_profile_ai_skill_path();
    write_skill_file_atomically(&temp_skill, MANGABA_PROFILE_SKILL_MD)?;

    let local_skill = custom_profile_ai_skill_path(custom_root);
    write_skill_file_atomically(&local_skill, MANGABA_PROFILE_SKILL_MD)?;

    Ok(ProfileAiSkillInfo {
        skill_path: local_skill.to_string_lossy().to_string(),
        temp_skill_path: temp_skill.to_string_lossy().to_string(),
        custom_root_dir: custom_root.to_string_lossy().to_string(),
        skill_content: MANGABA_PROFILE_SKILL_MD.to_string(),
    })
}

#[tauri::command]
pub fn get_profile_ai_skill(app: AppHandle) -> CommandResult<ProfileAiSkillInfo> {
    let root = profile_custom_root(&app)?;
    provision_profile_ai_skill(&root)
}

const MIEL_RETRO_THEME_CSS: &str = r##".mangaba-profile-root {
  --profile-bg: #f7f4ef;
  --profile-surface: rgba(255, 255, 255, 0.84);
  --profile-surface-alt: rgba(220, 233, 216, 0.62);
  --profile-surface-alpha: 0.84;
  --profile-glass-blur: 8px;
  --profile-border: #b8c0b4;
  --profile-text: #1f2620;
  --profile-text-muted: #4c574d;
  --profile-accent: #4e7454;
  --profile-highlight-bg: #cbe0c7;
  --profile-radius: 6px;
  --profile-font: var(--font-sans, system-ui, sans-serif);
  --profile-gap: 14px;
  color: var(--profile-text);
  font-family: var(--profile-font);
}

.dark .mangaba-profile-root {
  --profile-bg: #141915;
  --profile-surface: rgba(24, 30, 25, 0.86);
  --profile-surface-alt: rgba(34, 46, 36, 0.72);
  --profile-surface-alpha: 0.86;
  --profile-border: #455447;
  --profile-text: #eef3ed;
  --profile-text-muted: #b8c7b9;
  --profile-accent: #7fb285;
  --profile-highlight-bg: rgba(92, 138, 99, 0.38);
}

.mangaba-profile-root .profile-window-frame,
.mangaba-profile-root .miel-window-frame {
  max-width: 1160px;
  margin: 0 auto;
  border: 1.5px solid var(--profile-border);
  border-radius: 8px;
  background: var(--profile-surface);
  color: var(--profile-text);
  box-shadow: 0 12px 32px rgba(24, 30, 24, 0.09);
  overflow: hidden;
}

.mangaba-profile-root .profile-window-titlebar,
.mangaba-profile-root .miel-titlebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 34px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--profile-border);
  background: linear-gradient(180deg, rgba(243, 244, 242, 0.94), rgba(231, 233, 229, 0.94));
  font-weight: 700;
  font-size: 13px;
}

.dark .mangaba-profile-root .profile-window-titlebar,
.dark .mangaba-profile-root .miel-titlebar {
  background: linear-gradient(180deg, rgba(35, 42, 36, 0.96), rgba(26, 32, 27, 0.96));
}

.mangaba-profile-root .profile-window-toolbar,
.mangaba-profile-root .miel-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 30px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--profile-border);
  background: var(--profile-surface);
  font-size: 12px;
}

.mangaba-profile-root .profile-window-addressbar,
.mangaba-profile-root .miel-addressbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  min-height: 32px;
  padding: 4px 12px;
  border-bottom: 1px solid var(--profile-border);
  background: var(--profile-surface-alt);
  font-size: 12px;
  color: var(--profile-text-muted);
}

.mangaba-profile-root .miel-sidebar-col {
  background: rgba(232, 243, 234, 0.86);
  border-right: 1px solid #d4dcd6;
}

.mangaba-profile-root .profile-boxed-header,
.mangaba-profile-root .miel-section-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--profile-border);
  border-radius: 2px;
  background: var(--profile-surface);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  box-shadow: 0 2px 0 rgba(0, 0, 0, 0.04);
}

.mangaba-profile-root .profile-highlight-pill,
.mangaba-profile-root .miel-highlight {
  background: var(--profile-highlight-bg);
  color: var(--profile-text);
  padding: 1px 5px;
  border-radius: 2px;
  font-weight: 600;
}

.mangaba-profile-root .profile-3col-grid {
  display: grid;
  grid-template-columns: 260px minmax(0, 1.35fr) minmax(0, 1fr);
  gap: var(--profile-gap);
  padding: 14px;
}

@media (max-width: 900px) {
  .mangaba-profile-root .profile-3col-grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .mangaba-profile-root .profile-window-frame,
  .mangaba-profile-root .miel-window-frame,
  .mangaba-profile-root .profile-glass-card {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    transition: none !important;
    animation: none !important;
  }
}
"##;

const TRANSLUCENT_GLASS_SNIPPET_CSS: &str = r##".mangaba-profile-root {
  --profile-surface-alpha: 0.68;
  --profile-glass-blur: 14px;
}

.mangaba-profile-root .profile-card,
.mangaba-profile-root .profile-window-frame,
.mangaba-profile-root .profile-callout-card,
.mangaba-profile-root .profile-glass-card,
.mangaba-profile-root .miel-panel {
  background: var(--profile-surface, rgba(255, 255, 255, 0.76));
  backdrop-filter: blur(var(--profile-glass-blur, 10px));
  -webkit-backdrop-filter: blur(var(--profile-glass-blur, 10px));
  transition: background-color 180ms ease, border-color 180ms ease;
}

.mangaba-profile-root:is(.dark, .dark *) .profile-glass-card,
.mangaba-profile-root:is(.dark, .dark *) .miel-panel {
  background: rgba(24, 28, 26, 0.78);
  border-color: rgba(140, 165, 148, 0.35);
}

@media (prefers-reduced-motion: reduce) {
  .mangaba-profile-root .profile-card,
  .mangaba-profile-root .profile-window-frame,
  .mangaba-profile-root .profile-callout-card,
  .mangaba-profile-root .profile-glass-card,
  .mangaba-profile-root .miel-panel {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    transition: none !important;
    animation: none !important;
  }
}
"##;

const MIEL_3COL_DECLARATIVE_LAYOUT_JSON: &str = r##"{
  "schemaVersion": 1,
  "id": "miel-3col",
  "name": "Janela Retrô 3 Colunas (estilo miel.zip)",
  "description": "Layout declarativo de 3 colunas com janela retrô translúcida em verde sálvia para o perfil pessoal Mangaba.",
  "chrome": {
    "type": "retro-window",
    "title": "miel.zip",
    "addressPrefix": "disk (D):",
    "showHandleInAddress": true,
    "toolbarLinks": [
      { "label": "sobre", "targetBlockId": "about" },
      { "label": "lendo", "targetBlockId": "reading" },
      { "label": "stats", "targetBlockId": "stats" },
      { "label": "favs", "targetBlockId": "favorites" }
    ]
  },
  "grid": {
    "columns": [
      { "id": "left", "width": "260px", "surface": "tinted" },
      { "id": "center", "width": "1.35fr", "surface": "clear" },
      { "id": "right", "width": "1fr", "surface": "clear" }
    ],
    "collapseBreakpointPx": 900
  },
  "slots": {
    "left": [
      { "kind": "widget", "widget": "avatar" },
      { "kind": "widget", "widget": "identity", "header": "SOBRE MIM !" },
      { "kind": "widget", "widget": "achievements", "header": "CONQUISTAS" },
      {
        "kind": "block",
        "block": {
          "id": "miel-highlights",
          "type": "highlightList",
          "visible": true,
          "title": "DESTAQUES",
          "items": [
            { "tag": "SEINEN", "label": "Dungeon Meshi", "detail": "Fantasia & culinária" },
            { "tag": "FANTASIA", "label": "Witch Hat Atelier", "detail": "Magia ilustrada" },
            { "tag": "SLICE", "label": "Yokohama Kaidashi Kikou", "detail": "Clássico contemplativo" }
          ]
        }
      }
    ],
    "center": [
      { "kind": "blockRef", "blockId": "about" },
      { "kind": "widget", "widget": "banner" },
      { "kind": "blockRef", "blockId": "reading" },
      {
        "kind": "block",
        "block": {
          "id": "miel-interests",
          "type": "callout",
          "visible": true,
          "variant": "icon-rail",
          "icon": "heart",
          "title": "Favoritos de leitura",
          "markdown": "*gêneros* **seinen**, mistério histórico, arte detalhada, reedições caprichadas."
        }
      }
    ],
    "right": [
      {
        "kind": "block",
        "block": {
          "id": "miel-status-note",
          "type": "callout",
          "visible": true,
          "variant": "compact",
          "title": "nota de leitura",
          "markdown": "lendo **1–2 capítulos** por noite com *chá verde*."
        }
      },
      {
        "kind": "block",
        "block": {
          "id": "miel-deco-art",
          "type": "decorativeImage",
          "visible": true,
          "src": "/mock-covers/bright-bg.png",
          "alt": "Ilustração decorativa do perfil"
        }
      },
      { "kind": "blockRef", "blockId": "stats" },
      { "kind": "blockRef", "blockId": "favorites" },
      {
        "kind": "block",
        "block": {
          "id": "miel-reading-rules",
          "type": "callout",
          "visible": true,
          "variant": "alert-box",
          "title": "EM PAUSA",
          "markdown": "Evitando spoilers até concluir os arcos atuais."
        }
      }
    ]
  }
}"##;

const MIEL_3COL_LAYOUT_JSON: &str = r##"{
  "version": 1,
  "name": "Miel Retro 3-Col",
  "columns": 3,
  "columnWidths": ["27%", "39%", "34%"],
  "chrome": {
    "enabled": true,
    "title": "miel.zip",
    "addressPrefix": "disk (D):",
    "toolbarLinks": [
      { "label": "sobre", "target": "#about" },
      { "label": "lendo", "target": "#reading" },
      { "label": "stats", "target": "#stats" }
    ]
  },
  "slots": [
    {
      "id": "miel-col1-avatar",
      "column": 1,
      "type": "sidebarWidget",
      "widget": "avatar"
    },
    {
      "id": "miel-col1-about",
      "column": 1,
      "type": "callout",
      "title": "SOBRE MIM",
      "body": "Leitor local-first com layout retrô em 3 colunas."
    },
    {
      "id": "miel-col1-achievements",
      "column": 1,
      "type": "sidebarWidget",
      "widget": "achievements"
    },
    {
      "id": "miel-col1-favorites",
      "column": 1,
      "type": "highlightList",
      "title": "FAVORITOS",
      "source": "favorites"
    },
    {
      "id": "miel-col2-bio",
      "column": 2,
      "type": "profileBlock",
      "blockId": "about"
    },
    {
      "id": "miel-col2-reading",
      "column": 2,
      "type": "profileBlock",
      "blockId": "reading"
    },
    {
      "id": "miel-col2-notes",
      "column": 2,
      "type": "callout",
      "title": "GOSTOS & LEITURAS",
      "body": "Seções personalizáveis sem alterar o código-fonte do app."
    },
    {
      "id": "miel-col3-completed",
      "column": 3,
      "type": "profileBlock",
      "blockId": "completed"
    },
    {
      "id": "miel-col3-stats",
      "column": 3,
      "type": "profileBlock",
      "blockId": "stats"
    },
    {
      "id": "miel-col3-favorites",
      "column": 3,
      "type": "profileBlock",
      "blockId": "favorites"
    }
  ]
}
"##;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_v2_profile_passes_validation() {
        let mut cfg = default_profile_config();
        assert_eq!(cfg.schema_version, 2);
        assert_eq!(cfg.theme.accent, "#d17a5f");
        assert_eq!(cfg.theme.background.value, "#faf6f0");
        assert_eq!(cfg.blocks.len(), 5);
        validate_and_sanitize_profile(&mut cfg).unwrap();
    }

    #[test]
    fn v1_to_v2_migration_preserves_data_and_assigns_deterministic_ids() {
        let v1 = serde_json::json!({
            "theme": {
                "accent": "#3b82f6",
                "background": { "type": "color", "value": "#111827" }
            },
            "avatar": "https://cdn.example.com/avatar.png",
            "blocks": [
                { "type": "about", "title": "Minha Bio", "markdown": "**Olá** mundo" },
                { "type": "mangaGrid", "title": "Lendo", "source": "reading", "limit": 8, "columns": 4 },
                { "type": "mangaGrid", "title": "Lendo 2", "source": "reading", "limit": 4, "columns": 4 }
            ]
        });

        let (migrated, was_v1) = migrate_profile_value(v1.clone()).unwrap();
        assert!(was_v1);
        assert_eq!(migrated.schema_version, 2);
        assert_eq!(migrated.theme.accent, "#3b82f6");
        assert_eq!(
            migrated.avatar.src.as_deref(),
            Some("https://cdn.example.com/avatar.png")
        );
        assert_eq!(migrated.avatar.fallback, "initials");
        assert_eq!(migrated.blocks.len(), 3);

        // Deterministic IDs across repeated migrations
        let (migrated_again, _) = migrate_profile_value(v1).unwrap();
        assert_eq!(migrated, migrated_again);

        match &migrated.blocks[0] {
            ProfileBlock::About {
                id,
                visible,
                title,
                markdown,
            } => {
                assert_eq!(id, "about");
                assert!(*visible);
                assert_eq!(title, "Minha Bio");
                assert_eq!(markdown, "**Olá** mundo");
            }
            _ => panic!("expected about block"),
        }
        match &migrated.blocks[2] {
            ProfileBlock::MangaGrid { id, .. } => {
                assert_eq!(id, "reading-2");
            }
            _ => panic!("expected mangaGrid block"),
        }

        // Also test v1 with avatar: null
        let v1_null_avatar = serde_json::json!({ "avatar": null });
        let (migrated_null, was_v1_null) = migrate_profile_value(v1_null_avatar).unwrap();
        assert!(was_v1_null);
        assert_eq!(migrated_null.avatar.src, None);
        assert_eq!(migrated_null.avatar.fallback, "initials");
    }

    #[test]
    fn table4_validation_rejects_invalid_ranges_caps_and_unsafe_urls() {
        // Bad accent hex
        let mut cfg = default_profile_config();
        cfg.theme.accent = "red".to_string();
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        // Bad overlay / blur
        let mut cfg = default_profile_config();
        cfg.theme.background.overlay = 1.5;
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        let mut cfg = default_profile_config();
        cfg.theme.background.blur = 25.0;
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        // Bad mangaGrid limit / columns
        let mut cfg = default_profile_config();
        cfg.blocks = vec![ProfileBlock::MangaGrid {
            id: "g1".to_string(),
            visible: true,
            title: "Grid".to_string(),
            source: "reading".to_string(),
            limit: 21,
            columns: 5,
        }];
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        let mut cfg = default_profile_config();
        cfg.blocks = vec![ProfileBlock::MangaGrid {
            id: "g1".to_string(),
            visible: true,
            title: "Grid".to_string(),
            source: "reading".to_string(),
            limit: 10,
            columns: 1,
        }];
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        // Global visible cap > 60
        let mut cfg = default_profile_config();
        cfg.blocks = (1..=4)
            .map(|i| ProfileBlock::MangaGrid {
                id: format!("g{i}"),
                visible: true,
                title: "Grid".to_string(),
                source: "reading".to_string(),
                limit: 20,
                columns: 5,
            })
            .collect();
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        // Unsafe URLs & XSS in markdown
        let mut cfg = default_profile_config();
        cfg.banner.src = Some("http://insecure.example.com/banner.jpg".to_string());
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        let mut cfg = default_profile_config();
        cfg.avatar.src = Some("data:image/svg+xml;base64,PHN2Zz4=".to_string());
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        let mut cfg = default_profile_config();
        cfg.blocks = vec![ProfileBlock::About {
            id: "about".to_string(),
            visible: true,
            title: "Oi".to_string(),
            markdown: "Olá <script>alert(1)</script>".to_string(),
        }];
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        // Valid local asset path passes
        let mut cfg = default_profile_config();
        cfg.avatar.src = Some("profile-custom/assets/sample.png".to_string());
        assert!(validate_and_sanitize_profile(&mut cfg).is_ok());
    }

    #[test]
    fn image_import_validates_magic_bytes_size_and_blocks_svg() {
        let root = std::env::temp_dir().join(format!("mangaba-img-test-{}", uuid::Uuid::new_v4()));
        let png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR";
        let res = import_profile_image_bytes(&root, png_bytes, "avatar.png").unwrap();
        assert_eq!(res.mime_type, "image/png");
        assert!(res.relative_path.starts_with("profile-custom/assets/"));
        assert!(res.data_url.starts_with("data:image/png;base64,"));
        assert!(Path::new(&res.local_path).exists());

        // SVG disguised as .png rejected
        let svg_bytes =
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
        assert!(import_profile_image_bytes(&root, svg_bytes, "evil.png").is_err());
        assert!(import_profile_image_bytes(&root, svg_bytes, "evil.svg").is_err());

        // Oversized > 5 MB rejected
        let mut big = Vec::with_capacity(MAX_PROFILE_IMAGE_BYTES + 10);
        big.extend_from_slice(b"\x89PNG\r\n\x1a\n");
        big.resize(MAX_PROFILE_IMAGE_BYTES + 1, 0u8);
        assert!(import_profile_image_bytes(&root, &big, "huge.png").is_err());

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn custom_files_reject_traversal_and_unsafe_css_and_install_miel_preset() {
        let root =
            std::env::temp_dir().join(format!("mangaba-custom-test-{}", uuid::Uuid::new_v4()));

        // Path traversal & invalid extension rejections
        assert!(save_custom_file_in_root(&root, "theme", "../evil.css", "body{}").is_err());
        assert!(save_custom_file_in_root(&root, "theme", "a/b.css", "body{}").is_err());
        assert!(save_custom_file_in_root(&root, "theme", "evil.js", "alert(1)").is_err());

        // CSS sanitizer blocks @import, expression(), http://, comment-splitting, </style>
        assert!(save_custom_file_in_root(
            &root,
            "theme",
            "bad-import.css",
            "@import url('https://evil.com/a.css');"
        )
        .is_err());
        assert!(save_custom_file_in_root(
            &root,
            "snippet",
            "bad-expr.css",
            ".mangaba-profile-root { width: ex/*x*/pression(alert(1)); }"
        )
        .is_err());
        assert!(save_custom_file_in_root(
            &root,
            "snippet",
            "bad-http.css",
            ".mangaba-profile-root { background: url(http://evil.com/x.png); }"
        )
        .is_err());
        assert!(save_custom_file_in_root(
            &root,
            "theme",
            "bad-tag.css",
            ".mangaba-profile-root {} </style><script>alert(1)</script>"
        )
        .is_err());

        // Install Miel preset writes all 3 files cleanly
        let catalog = install_miel_preset_in_root(&root).unwrap();
        assert!(catalog
            .themes
            .iter()
            .any(|f| f.filename == "miel-retro.css"));
        assert!(catalog
            .snippets
            .iter()
            .any(|f| f.filename == "translucent-glass.css"));
        assert!(catalog
            .layouts
            .iter()
            .any(|f| f.filename == "miel-3col.json"));

        let css_read = read_custom_file_in_root(&root, "theme", "miel-retro.css").unwrap();
        assert!(css_read.contains("--profile-bg"));
        assert!(css_read.contains("prefers-reduced-motion"));

        // Layout validation rejects script, http://, and unknown slot types
        assert!(save_custom_file_in_root(
            &root,
            "layout",
            "bad-script.json",
            r#"{"columns":3,"slots":[{"type":"callout","body":"<script>alert(1)</script>"}]}"#
        )
        .is_err());
        assert!(save_custom_file_in_root(
            &root,
            "layout",
            "bad-slot.json",
            r#"{"columns":3,"slots":[{"type":"iframeWidget"}]}"#
        )
        .is_err());
        assert!(save_custom_file_in_root(
            &root,
            "layout",
            "bad-http.json",
            r#"{"columns":3,"slots":[{"type":"decorativeImage","src":"http://evil.com/a.png"}]}"#
        )
        .is_err());

        // Delete removes custom file cleanly
        delete_custom_file_in_root(&root, "theme", "miel-retro.css").unwrap();
        let after_del = list_custom_files_in_root(&root).unwrap();
        assert!(!after_del
            .themes
            .iter()
            .any(|f| f.filename == "miel-retro.css"));

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn url_and_image_allowlists_enforce_security_boundaries() {
        assert!(validate_external_https_url("https://mangadex.org/user/123", "url").is_ok());
        assert!(validate_external_https_url("http://mangadex.org", "url").is_err());
        assert!(validate_external_https_url("javascript:alert(1)", "url").is_err());
        assert!(validate_external_https_url("file:///etc/passwd", "url").is_err());

        assert!(validate_image_ref("https://uploads.mangadex.org/covers/a/b.jpg", "img").is_ok());
        assert!(validate_image_ref("profile-custom/assets/abc.webp", "img").is_ok());
        assert!(
            validate_image_ref("asset://localhost/profile-custom/assets/abc.png", "img").is_ok()
        );
        assert!(validate_image_ref("data:image/png;base64,iVBORw0KGgo=", "img").is_ok());

        assert!(validate_image_ref("http://example.com/a.png", "img").is_err());
        assert!(validate_image_ref("data:image/svg+xml;base64,PHN2Zz4=", "img").is_err());
        assert!(validate_image_ref("data:text/html;base64,PHNjcmlwdD4=", "img").is_err());
        assert!(validate_image_ref("profile-custom/assets/../secret.png", "img").is_err());
        assert!(validate_image_ref("asset://localhost/evil.svg#.png", "img").is_err());
        assert!(validate_image_ref("http://asset.localhost/evil.svg#.png", "img").is_err());
        assert!(validate_image_ref("asset://localhost/%2e%2e/secret.png", "img").is_err());
        assert!(validate_image_ref(
            "asset://localhost/profile-custom/assets/abc.png?v=1#top",
            "img"
        )
        .is_ok());
        assert!(validate_image_ref(
            "data:image/png;base64,AAAA);background:url(https://evil.com)",
            "img"
        )
        .is_err());
        assert!(validate_image_ref("data:image/png;base64,AAAA BBBB", "img").is_err());
    }

    #[test]
    fn css_sanitizer_blocks_escapes_protocol_relative_and_unscoped_selectors() {
        // CSS escape sequences & backslash-newline continuations
        for bad_css in [
            r"@\69 mport url('https://evil.com/a.css');",
            r"@\69mport url('https://evil.com/a.css');",
            r".mangaba-profile-root { background: url(\6a avascript:alert(1)); }",
            r".mangaba-profile-root { background: url(\68ttp://evil.com/a.png); }",
            r".mangaba-profile-root { width: \65xpression(alert(1)); }",
            r".mangaba-profile-root { width: expression (alert(1)); }",
            r".mangaba-profile-root { \62 ehavior: url(https://evil.com/a.htc); }",
            r".mangaba-profile-root { \000062ehavior: url(https://evil.com/a.htc); }",
            ".mangaba-profile-root { background: url('ht\\\ntp://evil.com/a.png'); }",
            ".mangaba-profile-root { background: url('ht\\\r\ntp://evil.com/a.png'); }",
            ".mangaba-profile-root { background: url(//evil.com/a.png); }",
            ".mangaba-profile-root { background: url(\"//evil.com/a.png\"); }",
            ".mangaba-profile-root { background: url('//evil.com/a.png'); }",
            ".mangaba-profile-root { background: url(file:///etc/passwd); }",
            // Unscoped selectors & disallowed @-rules
            "body { display: none; }",
            ":root { --bg: #000; }",
            "* { color: red; }",
            ".other { color: red; }",
            ".mangaba-profile-root, .other { color: red; }",
            ".mangaba-profile-root-evil { color: red; }",
            "@media (max-width: 640px) { body { color: red; } }",
            "@supports (display: grid) { * { color: red; } }",
            "@font-face { font-family: evil; src: url(https://evil.com/f.woff2); }",
        ] {
            assert!(
                sanitize_and_validate_css(bad_css).is_err(),
                "expected CSS to be rejected: {bad_css}"
            );
        }

        // Valid scoped CSS with comments, @media, @supports, and @keyframes passes & strips comments
        let valid_css = r#"
            /* secret comment */
            .mangaba-profile-root { color: #111; /* inline */ }
            @media (prefers-reduced-motion: reduce) {
              .mangaba-profile-root .card { transition: none !important; }
            }
            @supports (backdrop-filter: blur(8px)) {
              .mangaba-profile-root .card { backdrop-filter: blur(8px); }
            }
            @keyframes fade-in {
              from { opacity: 0; }
              50% { opacity: 0.5; }
              to { opacity: 1; }
            }
        "#;
        let sanitized = sanitize_and_validate_css(valid_css).unwrap();
        assert!(!sanitized.contains("secret comment"));
        assert!(!sanitized.contains("inline"));
        assert!(sanitized.contains(".mangaba-profile-root"));
    }

    #[test]
    fn background_value_markdown_identity_and_layout_enforce_hardening() {
        for bad_bg in [
            "ex/*x*/pression(alert(1))",
            "url(ht/*x*/tp://evil.com/track.png)",
            "url(data:image/svg+xml,%3Csvg%3E%3C/svg%3E)",
            "url(data:text/html,abc)",
            "url(file:///etc/passwd)",
            "url(//evil.com/leak.png)",
            r"url(\68ttp://evil.com/leak.png)",
            "url(https://cdn.example.com/bg.png)",
        ] {
            let mut cfg = default_profile_config();
            cfg.theme.background.bg_type = "color".to_string();
            cfg.theme.background.value = bad_bg.to_string();
            assert!(
                validate_and_sanitize_profile(&mut cfg).is_err(),
                "expected bg value to be rejected: {bad_bg}"
            );
        }

        // identity.joinedAt validation
        let mut cfg = default_profile_config();
        cfg.identity = Some(crate::profile_models::ProfileIdentity {
            joined_at: Some("<script>alert(1)</script>".to_string()),
            ..Default::default()
        });
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        let mut cfg = default_profile_config();
        cfg.identity = Some(crate::profile_models::ProfileIdentity {
            joined_at: Some("a".repeat(65)),
            ..Default::default()
        });
        assert!(validate_and_sanitize_profile(&mut cfg).is_err());

        // Markdown blocks protocol-relative // and file:// while allowing https://
        assert!(reject_dangerous_markdown("[evil](//evil.com)", "md").is_err());
        assert!(reject_dangerous_markdown("[local](file:///etc/passwd)", "md").is_err());
        assert!(reject_dangerous_markdown("[ok](https://mangadex.org)", "md").is_ok());

        // Layout JSON blocks //, file://, and invalid decorativeImage.src while allowing valid https://
        assert!(validate_layout_json(
            r#"{"columns":3,"slots":[{"type":"decorativeImage","src":"//evil.com/x.png"}]}"#
        )
        .is_err());
        assert!(validate_layout_json(
            r#"{"columns":3,"slots":[{"type":"decorativeImage","src":"file:///etc/passwd"}]}"#
        )
        .is_err());
        assert!(validate_layout_json(
            r#"{"columns":3,"slots":[{"type":"decorativeImage","src":"asset://localhost/evil.svg#.png"}]}"#
        )
        .is_err());
        assert!(validate_layout_json(
            r#"{"columns":3,"slots":[{"type":"decorativeImage","src":"https://cdn.example.com/sticker.png"}]}"#
        )
        .is_ok());
    }

    #[test]
    fn migrate_profile_value_handles_explicit_nulls_and_empty_avatar() {
        let v1_nulls = serde_json::json!({
            "theme": null,
            "banner": null,
            "sidebar": null,
            "blocks": null,
            "avatar": ""
        });
        let (migrated, was_v1) = migrate_profile_value(v1_nulls).unwrap();
        assert!(was_v1);
        assert_eq!(migrated.schema_version, 2);
        assert_eq!(migrated.theme.accent, "#d17a5f");
        assert_eq!(migrated.banner.banner_type, "gradient");
        assert_eq!(migrated.avatar.src, None);
        assert_eq!(migrated.blocks.len(), 5);

        let v1_nested_nulls = serde_json::json!({
            "theme": {
                "accent": null,
                "mode": null,
                "radius": null,
                "font": null,
                "background": {
                    "type": null,
                    "value": null,
                    "image": null,
                    "overlay": null,
                    "blur": null
                }
            },
            "banner": {
                "type": null,
                "src": null,
                "position": null
            },
            "avatar": { "src": "   ", "fallback": null }
        });
        let (migrated_nested, _) = migrate_profile_value(v1_nested_nulls).unwrap();
        assert_eq!(migrated_nested.theme.accent, "#d17a5f");
        assert_eq!(migrated_nested.theme.background.bg_type, "color");
        assert_eq!(migrated_nested.theme.background.value, "#faf6f0");
        assert_eq!(migrated_nested.theme.background.overlay, 0.35);
        assert_eq!(migrated_nested.banner.position, "center 30%");
        assert_eq!(migrated_nested.avatar.src, None);
    }

    #[test]
    fn base64_predecode_size_cap_and_auth_sync_helpers() {
        let oversized_invalid_b64 = "!".repeat((MAX_PROFILE_IMAGE_BYTES * 4 / 3) + 100);
        let err = decode_profile_image_base64(&oversized_invalid_b64).unwrap_err();
        assert!(
            err.contains("5 MB"),
            "expected pre-decode 5 MB error before base64 decoding, got: {err}"
        );

        let client = crate::mangadex::MangaDexClient::with_base_url(
            "Mangaba-Test/1.0".to_string(),
            Some("tok".to_string()),
            "https://api.mangadex.org".to_string(),
        )
        .unwrap();
        assert!(!is_mangadex_auth_error(
            &client,
            &anyhow::anyhow!("MangaDex returned 503")
        ));
        assert!(is_mangadex_auth_error(
            &client,
            &anyhow::anyhow!("mangadex_token_expired")
        ));
        client.mark_auth_invalid();
        assert!(is_mangadex_auth_error(
            &client,
            &anyhow::anyhow!("anything")
        ));
        let fallback = local_fallback_sync_result("mangadex_token_expired".to_string());
        assert_eq!(fallback.sync_state, "local");
        assert!(!fallback.synced);
        assert_eq!(fallback.warnings, vec!["mangadex_token_expired"]);
    }

    #[cfg(unix)]
    #[test]
    fn custom_files_block_symlinks_escaping_root() {
        let base =
            std::env::temp_dir().join(format!("mangaba-symlink-test-{}", uuid::Uuid::new_v4()));
        let custom_root = base.join("profile-custom");
        ensure_profile_custom_dirs(&custom_root).unwrap();
        let outside_file = base.join("outside-secret.css");
        std::fs::write(&outside_file, ".mangaba-profile-root { color: red; }").unwrap();

        let symlink_path = custom_root.join("themes").join("escape.css");
        std::os::unix::fs::symlink(&outside_file, &symlink_path).unwrap();

        assert!(read_custom_file_in_root(&custom_root, "theme", "escape.css").is_err());
        assert!(save_custom_file_in_root(
            &custom_root,
            "theme",
            "escape.css",
            ".mangaba-profile-root { color: blue; }"
        )
        .is_err());
        let catalog = list_custom_files_in_root(&custom_root).unwrap();
        assert!(!catalog.themes.iter().any(|f| f.filename == "escape.css"));

        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn ai_skill_provisioning_and_declarative_grid_layouts_work() {
        let root =
            std::env::temp_dir().join(format!("mangaba-skill-test-{}", uuid::Uuid::new_v4()));
        let skill_info = provision_profile_ai_skill(&root).unwrap();

        assert!(skill_info
            .temp_skill_path
            .contains("mangaba-skills"));
        assert!(skill_info.temp_skill_path.ends_with("SKILL.md"));
        assert!(skill_info.skill_path.ends_with("SKILL.md"));
        assert!(Path::new(&skill_info.temp_skill_path).exists());
        assert!(Path::new(&skill_info.skill_path).exists());

        let disk_content = std::fs::read_to_string(&skill_info.temp_skill_path).unwrap();
        assert!(disk_content.starts_with("---\nname: mangaba-profile-customizer\n"));
        for kw in [
            "--profile-bg",
            "--profile-surface",
            "--profile-glass-blur",
            "--profile-text",
            ".mangaba-profile-root",
            "schemaVersion",
            "WCAG AA",
        ] {
            assert!(
                disk_content.contains(kw),
                "expected SKILL.md to contain keyword {kw}"
            );
        }

        let catalog = list_custom_files_in_root(&root).unwrap();
        assert_eq!(
            catalog.temp_skill_path.as_deref(),
            Some(skill_info.temp_skill_path.as_str())
        );
        assert_eq!(
            catalog.skill_path.as_deref(),
            Some(skill_info.skill_path.as_str())
        );

        let _ = std::fs::remove_dir_all(root);

        // Declarative grid.columns + object-keyed slots layout validation
        assert!(validate_layout_json(MIEL_3COL_DECLARATIVE_LAYOUT_JSON).is_ok());

        // Unsafe toolbarLinks rejected
        assert!(validate_layout_json(
            r#"{"columns":3,"chrome":{"toolbarLinks":[{"label":"x","url":"javascript:alert(1)"}]},"slots":[]}"#
        )
        .is_err());

        // Empty v1 object rejected
        assert!(migrate_profile_value(serde_json::json!({})).is_err());
    }
}
