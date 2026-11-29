// Noise supplies authenticated encryption, handshake freshness and transport nonces.
// Each application message is split across authenticated records (Noise limit 65535).
use anyhow::{ensure, Result};
use serde::{de::DeserializeOwned, Serialize};
use std::{
    io::{Read, Write},
    net::TcpStream,
    time::Duration,
};
pub const LIMIT: usize = 64 * 1024 * 1024;
const CHUNK: usize = 60 * 1024;
fn put(s: &mut TcpStream, data: &[u8]) -> Result<()> {
    s.write_all(&u16::try_from(data.len())?.to_be_bytes())?;
    s.write_all(data)?;
    Ok(())
}
fn get(s: &mut TcpStream, limit: usize) -> Result<Vec<u8>> {
    let mut size = [0; 2];
    s.read_exact(&mut size)?;
    let len = usize::from(u16::from_be_bytes(size));
    ensure!(len <= limit, "Quadro incompatível com o protocolo Mangaba");
    let mut bytes = vec![0; len];
    s.read_exact(&mut bytes)?;
    Ok(bytes)
}
pub struct Channel {
    stream: TcpStream,
    cipher: snow::TransportState,
}
impl Channel {
    pub fn open(mut stream: TcpStream, key: &[u8; 32], client: bool) -> Result<(Self, String)> {
        stream.set_nonblocking(false)?;
        stream.set_read_timeout(Some(Duration::from_secs(15)))?;
        stream.set_write_timeout(Some(Duration::from_secs(20)))?;
        stream.set_nodelay(true)?;
        let builder = snow::Builder::new("Noise_NNpsk0_25519_ChaChaPoly_SHA256".parse()?)
            .prologue(b"Mangaba LAN sync v1")
            .psk(0, key);
        let mut noise = if client {
            builder.build_initiator()?
        } else {
            builder.build_responder()?
        };
        let mut buf = [0; 256];
        if !client {
            noise.read_message(&get(&mut stream, 256)?, &mut buf)?;
        }
        let n = noise.write_message(&[], &mut buf)?;
        put(&mut stream, &buf[..n])?;
        if client {
            noise.read_message(&get(&mut stream, 256)?, &mut buf)?;
        }
        let sas = u32::from_be_bytes(noise.get_handshake_hash()[..4].try_into()?) % 1_000_000;
        stream.set_read_timeout(Some(Duration::from_secs(310)))?;
        Ok((
            Self {
                stream,
                cipher: noise.into_transport_mode()?,
            },
            format!("{sas:06}"),
        ))
    }
    fn record(&mut self, data: &[u8]) -> Result<()> {
        let mut out = vec![0; data.len() + 16];
        let n = self.cipher.write_message(data, &mut out)?;
        put(&mut self.stream, &out[..n])
    }
    fn read_record(&mut self) -> Result<Vec<u8>> {
        let packet = get(&mut self.stream, u16::MAX as usize)?;
        let mut out = vec![0; packet.len()];
        let n = self.cipher.read_message(&packet, &mut out)?;
        out.truncate(n);
        Ok(out)
    }
    pub fn bytes(&mut self, data: &[u8]) -> Result<()> {
        ensure!(data.len() <= LIMIT, "Mensagem muito grande");
        self.record(&(data.len() as u32).to_be_bytes())?;
        for chunk in data.chunks(CHUNK) {
            self.record(chunk)?;
        }
        Ok(())
    }
    pub fn receive(&mut self, cap: usize) -> Result<Vec<u8>> {
        let size = u32::from_be_bytes(
            self.read_record()?
                .try_into()
                .map_err(|_| anyhow::anyhow!("Mensagem inválida"))?,
        ) as usize;
        ensure!(size <= cap.min(LIMIT), "Mensagem excede o tamanho esperado");
        let mut data = Vec::with_capacity(size);
        while data.len() < size {
            let chunk = self.read_record()?;
            ensure!(
                !chunk.is_empty() && chunk.len() <= size - data.len(),
                "Registro inválido"
            );
            data.extend(chunk);
        }
        Ok(data)
    }
    pub fn send<T: Serialize>(&mut self, v: &T) -> Result<()> {
        self.bytes(&serde_json::to_vec(v)?)
    }
    pub fn read<T: DeserializeOwned>(&mut self) -> Result<T> {
        Ok(serde_json::from_slice(&self.receive(16 * 1024 * 1024)?)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    #[test]
    fn authenticated_records_transfer_large_page_and_match_confirmation() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let t = std::thread::spawn(move || {
            let (s, _) = l.accept().unwrap();
            let (mut channel, code) = Channel::open(s, &[7; 32], false).unwrap();
            channel.bytes(&vec![42; 170000]).unwrap();
            code
        });
        let (mut channel, code) =
            Channel::open(TcpStream::connect(addr).unwrap(), &[7; 32], true).unwrap();
        assert_eq!(channel.receive(170000).unwrap(), vec![42; 170000]);
        assert_eq!(t.join().unwrap(), code);
    }
    #[test]
    fn wrong_invite_key_is_rejected() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let t = std::thread::spawn(move || {
            Channel::open(l.accept().unwrap().0, &[8; 32], false).is_err()
        });
        assert!(Channel::open(TcpStream::connect(addr).unwrap(), &[7; 32], true).is_err());
        assert!(t.join().unwrap());
    }
}
