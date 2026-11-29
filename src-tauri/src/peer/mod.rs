mod catalog;
mod wire;
use crate::{database::Database, secure_store, AppState};
use anyhow::{anyhow, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use catalog::{Book, Reading};
use rand::{rngs::OsRng, RngCore};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    net::{Ipv4Addr, Shutdown, SocketAddrV4, TcpListener, TcpStream},
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use wire::Channel;
const PORT: u16 = 48172;
const WAIT: Duration = Duration::from_secs(300);
#[derive(Default, Clone, Serialize)]
pub struct View {
    phase: String,
    message: String,
    invite: String,
    code: String,
    done: u64,
    total: u64,
    published: u32,
    desktop: String,
    mobile: String,
}
#[derive(Default)]
struct Session {
    view: View,
    decision: Option<String>,
    stream: Option<TcpStream>,
    busy: bool,
    cancelled: bool,
}
#[derive(Default, Clone)]
pub struct PeerSync(Arc<Mutex<Session>>);
impl PeerSync {
    fn check(&self) -> Result<()> {
        ensure!(!self.0.lock().unwrap().cancelled, "Sincronização cancelada");
        Ok(())
    }
    fn update(&self, f: impl FnOnce(&mut View)) {
        f(&mut self.0.lock().unwrap().view)
    }
    fn wait(&self, phase: &str, message: &str) -> Result<String> {
        self.update(|v| {
            v.phase = phase.into();
            v.message = message.into()
        });
        let start = Instant::now();
        loop {
            self.check()?;
            if let Some(d) = self.0.lock().unwrap().decision.take() {
                return Ok(d);
            }
            ensure!(start.elapsed() < WAIT, "Tempo de confirmação esgotado");
            thread::sleep(Duration::from_millis(100));
        }
    }
    fn watch(&self, s: &TcpStream) -> Result<()> {
        let mut state = self.0.lock().unwrap();
        ensure!(!state.cancelled, "Cancelado");
        state.stream = Some(s.try_clone()?);
        Ok(())
    }
    fn start(&self, work: impl FnOnce(PeerSync) -> Result<()> + Send + 'static) -> Result<()> {
        let mut s = self.0.lock().unwrap();
        ensure!(!s.busy, "Há uma sincronização em andamento");
        *s = Session {
            busy: true,
            view: View {
                phase: "working".into(),
                message: "Preparando…".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        drop(s);
        let sync = self.clone();
        thread::spawn(move || {
            let result = work(sync.clone());
            let mut s = sync.0.lock().unwrap();
            s.busy = false;
            s.stream = None;
            s.view.invite.clear();
            s.view.code.clear();
            match result {
                Ok(()) => {
                    s.view.phase = "done".into();
                    s.view.message = "Sincronização concluída".into();
                }
                Err(e) => {
                    s.view.phase = "error".into();
                    s.view.message = if s.cancelled {
                        "Sincronização cancelada".into()
                    } else {
                        if e.downcast_ref::<std::io::Error>().is_some() {
                            format!("Conexão interrompida. Confira a rede e abra outra sessão para retomar. ({e:#})")
                        } else {
                            format!("{e:#}")
                        }
                    };
                }
            }
        });
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
struct Credential {
    id: String,
    key: String,
}
#[derive(Serialize, Deserialize)]
pub struct Paired {
    id: String,
    name: String,
    address: String,
}
fn random() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    B64.encode(bytes)
}
fn secret(key: &str) -> Result<[u8; 32]> {
    B64.decode(key)?
        .try_into()
        .map_err(|_| anyhow!("Chave inválida"))
}
fn remember(db: &Database, c: &Credential, name: &str, address: &str) -> Result<()> {
    uuid::Uuid::parse_str(&c.id)?;
    secret(&c.key)?;
    secure_store::set(&format!("peer-{}", c.id), &c.key)?;
    db.conn.lock().unwrap().execute(
        "INSERT OR REPLACE INTO peer_devices VALUES(?1,?2,?3)",
        params![c.id, name, address],
    )?;
    Ok(())
}
fn known(db: &Database, id: &str) -> Result<(String, String)> {
    let addr = db
        .conn
        .lock()
        .unwrap()
        .query_row("SELECT address FROM peer_devices WHERE id=?", [id], |r| {
            r.get(0)
        })
        .optional()?
        .context("Dispositivo não pareado")?;
    Ok((
        addr,
        secure_store::get(&format!("peer-{id}"))?.context("Pareamento indisponível")?,
    ))
}
fn local(addr: Ipv4Addr) -> bool {
    addr.is_private() || addr.is_link_local() || addr.is_loopback()
}
fn address(text: &str) -> Result<SocketAddrV4> {
    let a = text.parse::<SocketAddrV4>()?;
    ensure!(
        local(*a.ip()) && a.port() == PORT,
        "Use o endereço IPv4 local mostrado no computador"
    );
    Ok(a)
}
fn invite(endpoint: &str, key: &str) -> String {
    format!("mangaba-p2p:1/{endpoint}/{key}")
}
fn parse_invite(raw: &str) -> Result<(SocketAddrV4, [u8; 32])> {
    let (a, k) = raw
        .trim()
        .strip_prefix("mangaba-p2p:1/")
        .and_then(|v| v.split_once('/'))
        .context("Convite inválido")?;
    Ok((address(a)?, secret(k)?))
}
fn size(books: &[Book]) -> u64 {
    books
        .iter()
        .flat_map(|b| &b.chapters)
        .flat_map(|c| &c.pages)
        .map(|p| p.len)
        .sum()
}
fn host(
    sync: PeerSync,
    db: Database,
    ids: Vec<String>,
    ip: String,
    peer: Option<String>,
) -> Result<()> {
    let endpoint = address(&format!("{ip}:{PORT}"))?;
    let listener =
        TcpListener::bind(endpoint).context("Não foi possível abrir a sessão nesta rede")?;
    let books = catalog::manifest(&db, &ids)?;
    let total = size(&books);
    let key = match &peer {
        Some(id) => known(&db, id)?.1,
        None => random(),
    };
    listener.set_nonblocking(true)?;
    sync.update(|v| {
        v.phase = "listening".into();
        v.total = total;
        v.message = format!("Aguardando celular em {endpoint}");
        if peer.is_none() {
            v.invite = invite(&endpoint.to_string(), &key);
        }
    });
    let start = Instant::now();
    let (mut conn, code) = loop {
        sync.check()?;
        ensure!(
            start.elapsed() < WAIT,
            "Sessão expirada. Abra uma nova sessão."
        );
        match listener.accept() {
            Ok((s, remote)) => {
                if !matches!(remote.ip(),std::net::IpAddr::V4(a) if local(a)) {
                    continue;
                }
                sync.watch(&s)?;
                if let Ok(channel) = Channel::open(s, &secret(&key)?, false) {
                    break channel;
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(80))
            }
            Err(e) => return Err(e.into()),
        }
    };
    drop(listener);
    ensure!(start.elapsed() < WAIT, "Convite expirado");
    sync.update(|v| {
        v.invite.clear();
        v.code = code;
    });
    if peer.is_none() {
        ensure!(
            sync.wait("approve", "Confira o código no celular e autorize o envio.")? == "yes",
            "Pareamento recusado"
        );
        let c = Credential {
            id: uuid::Uuid::new_v4().to_string(),
            key: random(),
        };
        conn.send(&c)?;
        let name: String = conn.read()?;
        remember(
            &db,
            &c,
            &name.chars().take(60).collect::<String>(),
            &endpoint.to_string(),
        )?;
        conn.send(&true)?;
    }
    sync.update(|v| {
        v.phase = "transfer".into();
        v.message = "Aguardando confirmação de recebimento".into();
    });
    conn.send(&books)?;
    for b in &books {
        for c in &b.chapters {
            sync.check()?;
            let missing: Vec<usize> = conn.read()?;
            ensure!(
                missing.last().is_none_or(|i| *i < c.pages.len())
                    && missing.windows(2).all(|v| v[0] < v[1]),
                "Lista de páginas inválida"
            );
            let cached = c
                .pages
                .iter()
                .enumerate()
                .filter(|(i, _)| missing.binary_search(i).is_err())
                .map(|(_, page)| page.len)
                .sum::<u64>();
            sync.update(|v| {
                v.done += cached;
                v.message = format!("{} · cap. {}", b.title, c.number);
            });
            for i in missing {
                sync.check()?;
                let bytes: Vec<u8> = db.conn.lock().unwrap().query_row(
                    "SELECT data FROM local_pages WHERE chapter_id=? AND page_index=?",
                    params![c.id, i],
                    |r| r.get(0),
                )?;
                conn.bytes(&bytes)?;
                sync.update(|v| v.done += bytes.len() as u64);
            }
            let ack: bool = conn.read()?;
            ensure!(ack, "Recebimento interrompido");
            sync.update(|v| {
                v.published += 1;
                v.message = format!("{} · cap. {}", b.title, c.number);
            });
        }
        let desktop = catalog::snapshot(&db.conn.lock().unwrap(), b)?;
        conn.send(&desktop)?;
        let merged: Reading = conn.read()?;
        catalog::apply(&db, b, &desktop, &merged, None)?;
        conn.send(&true)?;
    }
    Ok(())
}
#[cfg(target_os = "android")]
fn connect_peer(addr: SocketAddrV4) -> Result<TcpStream> {
    use socket2::{Domain, Protocol, Socket, Type};
    use std::os::fd::AsRawFd;
    #[derive(Deserialize)]
    struct Route {
        network: u64,
        label: String,
    }
    #[link(name = "android")]
    extern "C" {
        fn android_setsocknetwork(network: u64, fd: i32) -> i32;
    }
    let route: Route = crate::android_integration::call(
        "peerRoute",
        serde_json::json!({"ip": addr.ip().to_string()}),
    )?;
    let socket = Socket::new(Domain::IPV4, Type::STREAM, Some(Protocol::TCP))?;
    if route.network != 0 {
        // The descriptor is owned by socket and remains open throughout this call.
        if unsafe { android_setsocknetwork(route.network, socket.as_raw_fd()) } != 0 {
            return Err(std::io::Error::last_os_error())
                .context("Não foi possível selecionar o Wi-Fi para o pareamento");
        }
    }
    socket
        .connect_timeout(&addr.into(), Duration::from_secs(8))
        .with_context(|| {
            format!(
                "Falha ao abrir TCP para {addr} pela {} (antes do pareamento)",
                route.label
            )
        })?;
    Ok(socket.into())
}

#[cfg(not(target_os = "android"))]
fn connect_peer(addr: SocketAddrV4) -> Result<TcpStream> {
    TcpStream::connect_timeout(&addr.into(), Duration::from_secs(8))
        .with_context(|| format!("Falha ao abrir TCP para {addr} (antes do pareamento)"))
}

fn receive(
    sync: PeerSync,
    db: Database,
    dir: PathBuf,
    inv: String,
    peer: Option<String>,
    override_addr: Option<String>,
) -> Result<()> {
    let (addr, key) = match &peer {
        Some(id) => {
            let (a, k) = known(&db, id)?;
            (
                address(
                    override_addr
                        .as_deref()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&a),
                )?,
                secret(&k)?,
            )
        }
        None => parse_invite(&inv)?,
    };
    sync.update(|v| v.message = format!("Conectando a {addr}…"));
    let stream = connect_peer(addr)?;
    sync.update(|v| v.message = format!("TCP conectado a {addr}. Autenticando o convite…"));
    sync.watch(&stream)?;
    let (mut conn, code) = Channel::open(stream, &key, true)
        .with_context(|| format!("TCP conectado a {addr}, mas a autenticação do convite falhou"))?;
    let id = if let Some(id) = peer {
        id
    } else {
        sync.update(|v| {
            v.phase = "waiting".into();
            v.code = code;
            v.message = "Confira este código no computador".into()
        });
        let c: Credential = conn.read()?;
        uuid::Uuid::parse_str(&c.id)?;
        secret(&c.key)?;
        conn.send(&format!("Android · {}", &c.id[..6]))?;
        ensure!(conn.read::<bool>()?, "Pareamento recusado");
        remember(
            &db,
            &c,
            &format!("Computador · {}", addr.ip()),
            &addr.to_string(),
        )?;
        c.id
    };
    let books: Vec<Book> = conn.read()?;
    catalog::validate(&books)?;
    sync.update(|v| {
        v.total = size(&books);
        v.code.clear();
    });
    let names = books
        .iter()
        .map(|b| b.title.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    ensure!(
        sync.wait("accept", &names)? == "yes",
        "Recebimento cancelado"
    );
    sync.update(|v| v.phase = "transfer".into());
    for b in &books {
        for c in &b.chapters {
            let requests = catalog::missing_images(&db, c, || sync.check())?;
            let required: u64 = requests.iter().map(|(_, weight)| weight).sum();
            ensure!(
                fs2::available_space(&dir)? >= required.saturating_mul(2) + 8 * 1024 * 1024,
                "Espaço insuficiente para receber o próximo volume."
            );
            sync.update(|v| {
                v.done += c.pages.iter().map(|p| p.len).sum::<u64>() - required;
                v.message = format!("{} · cap. {}", b.title, c.number);
            });
            let indices: Vec<_> = requests.iter().map(|(i, _)| *i).collect();
            conn.send(&indices)?;
            for (i, weight) in requests {
                sync.check()?;
                let p = &c.pages[i];
                let bytes = conn.receive(p.len as usize)?;
                catalog::stage(&db, p, &bytes)?;
                sync.update(|v| v.done += weight);
            }
            catalog::publish(&db, b, c)?;
            sync.update(|v| v.published += 1);
            conn.send(&true)?;
        }
        let desktop: Reading = conn.read()?;
        ensure!(
            b.chapters.iter().all(|c| desktop.marks.contains_key(&c.id)),
            "Estado remoto incompleto"
        );
        let mobile = catalog::snapshot(&db.conn.lock().unwrap(), b)?;
        let base = catalog::baseline(&db, &id, b)?;
        let prefer_mobile = if catalog::conflicts(&base, &desktop, &mobile) {
            sync.update(|v| {
                v.desktop = catalog::position_label(b, &desktop);
                v.mobile = catalog::position_label(b, &mobile);
            });
            sync.wait(
                "conflict",
                &format!("Escolha onde continuar em {}", b.title),
            )? == "mobile"
        } else {
            false
        };
        let next = catalog::merge(b, &base, &desktop, &mobile, prefer_mobile);
        conn.send(&next)?;
        ensure!(conn.read::<bool>()?, "Alteração não confirmada");
        catalog::apply(&db, b, &mobile, &next, Some(&id))?;
        sync.update(|v| v.phase = "transfer".into());
    }
    db.conn.lock().unwrap().execute(
        "UPDATE peer_devices SET address=?2 WHERE id=?1",
        params![id, addr.to_string()],
    )?;
    Ok(())
}
#[tauri::command]
pub fn peer_status(sync: State<'_, PeerSync>) -> View {
    sync.0.lock().unwrap().view.clone()
}
#[tauri::command]
pub fn peer_addresses() -> Result<Vec<String>, String> {
    let mut ips = if_addrs::get_if_addrs()
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(v) if local(v) && !v.is_loopback() => Some(v.to_string()),
            _ => None,
        })
        .collect::<Vec<_>>();
    ips.sort();
    ips.dedup();
    Ok(ips)
}
#[tauri::command]
pub fn peer_list(state: State<'_, AppState>) -> Result<Vec<Paired>, String> {
    let db = state.db.conn.lock().unwrap();
    let mut stmt = db
        .prepare("SELECT id,name,address FROM peer_devices ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Paired {
                id: r.get(0)?,
                name: r.get(1)?,
                address: r.get(2)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn peer_forget(
    state: State<'_, AppState>,
    sync: State<'_, PeerSync>,
    id: String,
) -> Result<(), String> {
    let s = sync.0.lock().unwrap();
    if s.busy {
        return Err("Encerre a sessão antes de remover o pareamento".into());
    }
    uuid::Uuid::parse_str(&id).map_err(|e| e.to_string())?;
    secure_store::delete(&format!("peer-{id}")).map_err(|e| e.to_string())?;
    let mut db = state.db.conn.lock().unwrap();
    let tx = db.transaction().map_err(|e| e.to_string())?;
    for sql in [
        "DELETE FROM peer_devices WHERE id=?",
        "DELETE FROM peer_baselines WHERE peer=?",
    ] {
        tx.execute(sql, [&id]).map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}
#[tauri::command]
pub fn peer_host(
    state: State<'_, AppState>,
    sync: State<'_, PeerSync>,
    ids: Vec<String>,
    ip: String,
    peer: Option<String>,
) -> Result<(), String> {
    let db = state.db.clone();
    sync.start(move |s| host(s, db, ids, ip, peer))
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn peer_receive(
    app: AppHandle,
    state: State<'_, AppState>,
    sync: State<'_, PeerSync>,
    invite: String,
    peer: Option<String>,
    address: Option<String>,
) -> Result<(), String> {
    let db = state.db.clone();
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    sync.start(move |s| {
        #[cfg(target_os = "android")]
        let display = |active: bool| {
            crate::android_integration::call::<()>(
                "transferDisplay",
                serde_json::json!({ "active": active }),
            )
        };
        #[cfg(target_os = "android")]
        display(true)?;
        let result = receive(s, db, dir, invite, peer, address);
        #[cfg(target_os = "android")]
        let _ = display(false);
        result
    })
    .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn peer_decide(sync: State<'_, PeerSync>, choice: String) -> Result<(), String> {
    let mut s = sync.0.lock().unwrap();
    if choice == "cancel" {
        s.cancelled = true;
        if let Some(stream) = &s.stream {
            let _ = stream.shutdown(Shutdown::Both);
        }
        return Ok(());
    }
    if !matches!(
        (s.view.phase.as_str(), choice.as_str()),
        ("approve" | "accept", "yes") | ("conflict", "desktop" | "mobile")
    ) || s.decision.is_some()
    {
        return Err("Confirmação inválida".into());
    }
    s.decision = Some(choice);
    s.view.phase = "working".into();
    Ok(())
}
