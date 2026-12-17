use crate::runtime::{
    network_error, now_millis, peer_origin, string_value, Peer, DISCOVERY_PROTOCOL, INPUT_ENDPOINT,
    INPUT_PROTOCOL, REMOTE_DELETED_MESSAGE,
};
use crate::ServiceError;
use aes_gcm::aead::{AeadInPlace, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce, Tag};
use base64::Engine;
use bytes::Bytes;
use futures_util::StreamExt;
use reqwest::header::{CONTENT_LENGTH, CONTENT_TYPE};
use ring::{agreement, hkdf, rand::SystemRandom};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;

pub const VERSION: &str = "aes-256-gcm-v1";
pub const MAX_CHUNK_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_BODY: usize = MAX_CHUNK_BYTES + 256 * 1024 + 32;
const MAX_AGE: u64 = 5 * 60 * 1000;

#[derive(Clone)]
pub struct TransportAuth {
    pub sender: String,
    pub receiver: String,
    pub secret: String,
    pub pairing_id: String,
}

impl TransportAuth {
    pub fn scope(&self) -> &str {
        if self.secret.is_empty() {
            "software"
        } else if self.pairing_id.is_empty() {
            "paired"
        } else {
            "pairing"
        }
    }

    pub fn aad(&self) -> String {
        format!(
            "{INPUT_PROTOCOL}|request|{}|{}|{}|{}",
            self.sender,
            self.receiver,
            self.scope(),
            self.pairing_id
        )
    }
}

pub fn keypair() -> Result<(agreement::EphemeralPrivateKey, String), ServiceError> {
    let private =
        agreement::EphemeralPrivateKey::generate(&agreement::X25519, &SystemRandom::new())
            .map_err(|_| "设备配对密钥生成失败。".to_string())?;
    let public = private
        .compute_public_key()
        .map_err(|_| "设备配对公钥生成失败。".to_string())?;
    Ok((
        private,
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(public.as_ref()),
    ))
}

pub fn pair_secret(
    private: agreement::EphemeralPrivateKey,
    remote_public: &str,
    initiator: &str,
    receiver: &str,
    request_id: &str,
    initiator_public: &str,
    receiver_public: &str,
) -> Result<String, ServiceError> {
    let public = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(remote_public)
        .map_err(|_| "设备配对公钥无效。".to_string())?;
    let transcript = format!(
        "{INPUT_PROTOCOL}|{initiator}|{receiver}|{request_id}|{initiator_public}|{receiver_public}"
    );
    let salt = hkdf::Salt::new(hkdf::HKDF_SHA256, transcript.as_bytes());
    let remote = agreement::UnparsedPublicKey::new(&agreement::X25519, public);
    let key = agreement::agree_ephemeral(private, &remote, |shared| {
        let info = [b"device-drop-pairing-key".as_slice()];
        let prk = salt.extract(shared);
        let mut key = [0u8; 32];
        prk.expand(&info, hkdf::HKDF_SHA256)
            .and_then(|okm| okm.fill(&mut key))?;
        Ok::<_, ring::error::Unspecified>(key)
    })
    .map_err(|_| "设备配对公钥无效。".to_string())?
    .map_err(|_| "设备配对密钥协商失败。".to_string())?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key))
}

fn cipher(secret: &str) -> Aes256Gcm {
    let domain = if secret.is_empty() {
        "software"
    } else {
        "paired"
    };
    let seed = if secret.is_empty() {
        "p4fHs7xM2dQ9yNcV8bLe6WzR1tKa5Guj"
    } else {
        secret
    };
    let digest = Sha256::digest(format!("{DISCOVERY_PROTOCOL}|{domain}|{seed}"));
    Aes256Gcm::new_from_slice(&digest).expect("AES-256 密钥长度固定")
}

pub fn encrypt(secret: &str, aad: &str, plaintext: &[u8]) -> Result<Vec<u8>, ServiceError> {
    encrypt_owned(secret, aad, plaintext.to_vec())
}

fn encrypt_owned(secret: &str, aad: &str, mut packet: Vec<u8>) -> Result<Vec<u8>, ServiceError> {
    let mut nonce = [0u8; 12];
    getrandom::getrandom(&mut nonce).map_err(|error| error.to_string())?;
    let end = packet.len() + 12;
    packet.resize(end + 16, 0);
    packet.copy_within(..end - 12, 12);
    packet[..12].copy_from_slice(&nonce);
    let tag = cipher(secret)
        .encrypt_in_place_detached(
            Nonce::from_slice(&nonce),
            aad.as_bytes(),
            &mut packet[12..end],
        )
        .map_err(|_| "键鼠共享加密失败。".to_string())?;
    packet[end..].copy_from_slice(&tag);
    Ok(packet)
}

pub fn decrypt(secret: &str, aad: &str, ciphertext: &[u8]) -> Result<Vec<u8>, ServiceError> {
    decrypt_owned(secret, aad, ciphertext.to_vec())
}

pub fn decrypt_owned(
    secret: &str,
    aad: &str,
    mut packet: Vec<u8>,
) -> Result<Vec<u8>, ServiceError> {
    if packet.len() < 28 || packet.len() > MAX_BODY {
        return Err("键鼠共享密文长度无效。".to_string());
    }
    let nonce: [u8; 12] = packet[..12].try_into().unwrap();
    let end = packet.len() - 16;
    let tag = Tag::clone_from_slice(&packet[end..]);
    cipher(secret)
        .decrypt_in_place_detached(
            Nonce::from_slice(&nonce),
            aad.as_bytes(),
            &mut packet[12..end],
            &tag,
        )
        .map_err(|_| "键鼠共享密钥不匹配或内容已被篡改。".to_string())?;
    packet.copy_within(12..end, 0);
    packet.truncate(end - 12);
    Ok(packet)
}

pub fn pack(metadata: &Value, bytes: impl Into<Vec<u8>>) -> Result<Vec<u8>, ServiceError> {
    let metadata = serde_json::to_vec(metadata).map_err(|e| e.to_string())?;
    let mut packet = bytes.into();
    if metadata.len() > 256 * 1024 || packet.len() > MAX_CHUNK_BYTES {
        return Err("键鼠共享载荷过大。".to_string());
    }
    let length = packet.len();
    let prefix = 4 + metadata.len();
    packet.reserve(prefix + 28);
    packet.resize(length + prefix, 0);
    packet.copy_within(..length, prefix);
    packet[..4].copy_from_slice(&(metadata.len() as u32).to_be_bytes());
    packet[4..prefix].copy_from_slice(&metadata);
    Ok(packet)
}

pub fn unpack(packet: Vec<u8>) -> Result<(Value, Bytes), ServiceError> {
    if packet.len() < 4 {
        return Err("键鼠共享载荷无效。".to_string());
    }
    let size = u32::from_be_bytes(packet[..4].try_into().unwrap()) as usize;
    if size > 256 * 1024 || size > packet.len() - 4 {
        return Err("键鼠共享元数据无效。".to_string());
    }
    let metadata: Value = serde_json::from_slice(&packet[4..4 + size]).map_err(|e| e.to_string())?;
    Ok((metadata, Bytes::from(packet).slice(4 + size..)))
}

#[derive(Default)]
pub struct ReplayGuard {
    seen: HashMap<String, u64>,
}

impl ReplayGuard {
    pub fn accept(&mut self, scope: &str, nonce: &[u8], sent_at: u64, now: u64) -> bool {
        if now.abs_diff(sent_at) > MAX_AGE {
            return false;
        }
        self.seen.retain(|_, expires| *expires > now);
        let id = format!(
            "{scope}:{}",
            base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(nonce)
        );
        if self.seen.contains_key(&id) || self.seen.len() >= 20_000 {
            return false;
        }
        self.seen.insert(id, sent_at.saturating_add(MAX_AGE + 1));
        true
    }
}

pub async fn secure_call(
    client: &reqwest::Client,
    peer: &Peer,
    auth: &TransportAuth,
    operation: &str,
    payload: Value,
    bytes: impl Into<Vec<u8>>,
) -> Result<Value, ServiceError> {
    let origin = peer_origin(peer)?;
    let aad = auth.aad();
    let plaintext = pack(
        &json!({ "operation": operation, "payload": payload, "sentAt": now_millis() }),
        bytes,
    )?;
    let encrypted = encrypt_owned(&auth.secret, &aad, plaintext)?;
    let request_nonce = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(&encrypted[..12]);
    let content_length = encrypted.len();
    let response = client
        .post(format!("{origin}{INPUT_ENDPOINT}"))
        .header("x-lan-version", VERSION)
        .header("x-lan-sender", &auth.sender)
        .header("x-lan-receiver", &auth.receiver)
        .header("x-lan-scope", auth.scope())
        .header("x-lan-pairing", &auth.pairing_id)
        .header(CONTENT_TYPE, "application/octet-stream")
        .header(CONTENT_LENGTH, content_length)
        .body(reqwest::Body::from(encrypted))
        .send()
        .await
        .map_err(network_error)?;
    let status = response.status();
    if response
        .headers()
        .get("x-lan-device-removed")
        .and_then(|value| value.to_str().ok())
        == Some("true")
    {
        return Err(REMOTE_DELETED_MESSAGE.to_string());
    }
    if response
        .headers()
        .get("x-lan-version")
        .and_then(|value| value.to_str().ok())
        != Some(VERSION)
    {
        return Err("对方未通过加密认证，请更新双方软件并重新配对。".to_string());
    }
    let mut content = Vec::new();
    let limit = if operation == "input-frame" {
        MAX_BODY
    } else {
        256 * 1024
    };
    let mut stream = response.bytes_stream();
    while let Some(bytes) = stream.next().await {
        let bytes = bytes.map_err(network_error)?;
        if content.len() + bytes.len() > limit {
            return Err("对方的加密响应过大。".to_string());
        }
        content.extend_from_slice(&bytes);
    }
    let plaintext = decrypt(
        &auth.secret,
        &format!("{aad}|response|{request_nonce}"),
        &content,
    )?;
    let response: Value = serde_json::from_slice(&plaintext).map_err(|e| e.to_string())?;
    if !status.is_success() || response["status"] != "success" {
        return Err(string_value(response.get("message")));
    }
    Ok(response["data"].clone())
}
