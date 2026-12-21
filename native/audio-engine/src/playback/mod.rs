//! 跨宿主播放接口。异步方法在 Tokio 运行时中调用，所有位置和时长均为秒
use std::sync::Arc;

use anyhow::Result;
use ffmpeg_audio::HttpCancelHandle;
use parking_lot::Mutex;
use tracing::{info, warn};

use crate::error::AudioResultExt;
use crate::metadata::AudioMetadata;
use crate::output::playback::PlaybackHandle;
use crate::player::{InnerPlayer, SeekTake};
use crate::{decoder, output};

pub use crate::decoder::transition_source::MixEnvelope;
pub use crate::error::AudioErrorKind;
pub use crate::output::{default_device_id, default_device_name, list_output_devices};
pub use crate::player::{AutoMixSettings, EventEmitter, PlayerEvent, PlayerState};
pub use preload::{PrepareNext, StemWindow};

mod controls;
mod device;
mod load;
mod preload;
mod seek;
mod transition;

/// 返回稳定的取消类别，宿主无需解析错误文本
fn superseded<T>() -> Result<T> {
    Err(anyhow::anyhow!("load 已被更新的 load 取代")).with_audio_kind(AudioErrorKind::Cancelled)
}

/// 多个调用方共享同一播放器，加载和提交之间不持锁
#[derive(Clone)]
pub struct Playback {
    pub(crate) inner: Arc<Mutex<InnerPlayer>>,
}

/// 在同一把锁内读取的播放状态和事件代次
pub struct PlaybackStatus {
    pub generation: u64,
    pub state: PlayerState,
    pub position: f64,
    pub duration: f64,
    pub volume: f32,
    pub is_finished: bool,
}

/// 加载结果，复用预载时保留起点
pub struct LoadResult {
    pub metadata: AudioMetadata,
    pub prepared_position: Option<f64>,
}

impl Playback {
    /// 创建播放器，首次加载时才打开设备
    pub fn new() -> Result<Self> {
        Ok(Self {
            inner: Arc::new(Mutex::new(InnerPlayer::new()?)),
        })
    }

    /// 注册事件接收器，回调只应投递消息，不能同步重入播放器
    pub fn on_event(&self, emitter: EventEmitter) {
        self.inner.lock().set_event_callback(emitter);
    }

    /// 当前播放代次，用于丢弃旧事件
    pub fn generation(&self) -> u64 {
        self.inner.lock().playback_generation()
    }

    /// 获取当前实际输出格式
    pub fn stream_info(&self) -> AudioStreamInfo {
        self.inner.lock().stream_info()
    }

    /// 获取同一时刻的状态、位置和时长
    pub fn status(&self) -> PlaybackStatus {
        let player = self.inner.lock();
        PlaybackStatus {
            generation: player.playback_generation(),
            state: player.state(),
            position: player.position(),
            duration: player.duration(),
            volume: player.volume(),
            is_finished: player.is_finished(),
        }
    }

    /// 恢复播放；如果已停止或播放结束，自动从头重新加载
    pub async fn play(&self) -> Result<()> {
        let (revival_source, position, generation) = {
            let mut player = self.inner.lock();
            let pos = player.position();
            let src = player.play()?;
            (src, pos, player.playback_generation())
        };
        if let Some(source) = revival_source {
            self.load_at(source, true, None, Some(position), Some(generation))
                .await?;
        }
        Ok(())
    }

    /// 暂停播放
    pub fn pause(&self) {
        self.inner.lock().pause();
    }

    /// 立即暂停播放，用于输出设备切换前阻止短暂串音
    pub fn pause_immediately(&self) {
        self.inner.lock().pause_immediately();
    }

    /// 停止播放并释放资源
    pub fn stop(&self) {
        self.inner.lock().stop();
    }
}

/// 当前真实音频流与硬件输出信息
pub struct AudioStreamInfo {
    /// 当前生效的音频输出设备名称
    pub device_name: String,
    /// 是否为独占模式输出
    pub is_exclusive: bool,
    /// 实际输出流采样率（Hz）
    pub output_sample_rate: u32,
    /// 实际输出流声道数
    pub output_channels: u32,
    /// 实际输出流位深（bits）
    pub output_bits: u32,
    /// 音源原始采样率（Hz）
    pub source_sample_rate: u32,
    /// 音源原始位深（bits）
    pub source_bits: u32,
    /// 是否发生了重采样（音源采样率 != 硬件输出采样率）
    pub is_resampling: bool,
    /// 均衡器是否启用
    pub is_equalizer_active: bool,
    /// 变速变调是否激活
    pub is_tempo_active: bool,
    /// 当前播放倍速
    pub speed: f64,
    /// 响度均衡是否启用
    pub is_normalization_active: bool,
    /// 输出限幅器是否激活（DSP 介入时为 true，纯直通时为 false）
    pub is_limiter_active: bool,
}
