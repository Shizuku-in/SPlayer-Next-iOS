use std::sync::Arc;

use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi_derive::napi;
use parking_lot::Mutex;
use tracing::info;

use crate::output::device_watcher;
use crate::playback::Playback;
use crate::player::{self, PlayerEvent, PlayerState};
use crate::{decoder, output};

use super::IntoNapiResult;

/// PlayerState → JS 字符串
fn state_to_str(state: PlayerState) -> &'static str {
    match state {
        PlayerState::Idle => "idle",
        PlayerState::Playing => "playing",
        PlayerState::Paused => "paused",
        PlayerState::Stopped => "stopped",
    }
}

/// 音频播放器，通过 napi-rs 暴露给 Node.js
#[napi]
pub struct AudioPlayer {
    core: Playback,
    device_watcher: Mutex<Option<device_watcher::DeviceWatcher>>,
}

mod controls;
mod device;
mod events;
mod load;
mod preload;
mod seek;
mod tail;
mod transition;
mod types;
mod vocal;
pub use types::*;

#[napi]
impl AudioPlayer {
    /// 创建新的播放器实例
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        let core = Playback::new().into_napi()?;
        info!("AudioPlayer 实例已创建");
        Ok(Self {
            core,
            device_watcher: Mutex::new(None),
        })
    }
}
