use super::*;
use crate::decoder::buffer::Shared;
use crate::dsp::{equalizer::Equalizer, tempo::StretchProcessor};
use crate::player::preload::{PreloadConfig, PreparedPlayback};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

/// 在后台准备下一曲，并在主线程按代次提交备用槽位
pub struct PrepareNext {
    inner: Arc<Mutex<InnerPlayer>>,
    id: String,
    source: String,
    start_position: f64,
    config: PreloadConfig,
    cover_dir: Option<String>,
    cancelled: Arc<AtomicBool>,
    stems: Option<StemWindow>,
}

/// 分离窗口在源时间轴上的位置
pub struct StemWindow {
    pub path: String,
    pub start_seconds: f64,
    pub frames: u32,
}

impl PrepareNext {
    /// 在阻塞线程完成已登记的预载任务并尝试提交
    pub fn run(self) -> Result<bool> {
        let ready = self.compute()?;
        Ok(self.commit(ready))
    }

    /// 解码首批 PCM，期间允许更新的任务取消
    pub(crate) fn compute(&self) -> Result<Option<PreparedPlayback>> {
        if self.cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let mut prepared = decoder::prepare_decode(
            &self.source,
            self.cover_dir.as_deref(),
            HttpCancelHandle::new(),
        )?;
        if self.cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        prepared.seek_start(self.start_position)?;
        let config = &self.config;
        let shared = Shared::new(config.sample_rate, config.channels);
        shared.set_preloading(true);
        shared.set_normalization_enabled(config.normalization);
        if let Some(stems) = &self.stems {
            shared.set_stems(Some(crate::decoder::stems::StemWindow::load(
                &stems.path,
                stems.start_seconds - self.start_position,
                stems.frames,
            )?));
        }
        let mut equalizer = Equalizer::new(config.sample_rate, config.channels);
        equalizer.set_enabled(config.eq_enabled);
        equalizer.set_band_gains(&config.bands);
        equalizer.set_preamp_db(config.preamp);
        let mut tempo = StretchProcessor::new(config.channels, config.sample_rate);
        tempo.set_speed(config.speed);
        tempo.set_pitch(config.pitch);
        tempo.set_pitch_sync(config.pitch_sync);
        let equalizer = Arc::new(Mutex::new(equalizer));
        let tempo = Arc::new(Mutex::new(tempo));
        let (metadata, decoder, cancel) = decoder::start_prepared_decode(
            prepared,
            Arc::clone(&shared),
            Arc::clone(&equalizer),
            Arc::clone(&tempo),
        )?;
        let ready = PreparedPlayback {
            id: self.id.clone(),
            source: self.source.clone(),
            config: config.clone(),
            start_position: self.start_position,
            keep_vocal_balance: false,
            metadata,
            shared,
            decoder: Some(decoder),
            cancel,
            equalizer,
            tempo,
        };
        loop {
            if self.cancelled.load(Ordering::Acquire) {
                return Ok(None);
            }
            anyhow::ensure!(!ready.shared.is_decode_failed(), "预载音频解码失败");
            if ready.shared.output_ready() {
                return Ok(Some(ready));
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    /// 只提交仍有效的槽位
    pub(crate) fn commit(&self, ready: Option<PreparedPlayback>) -> bool {
        let Some(ready) = ready else {
            return false;
        };
        let mut player = self.inner.lock();
        if self.cancelled.load(Ordering::Acquire) || player.preload.id.as_deref() != Some(&ready.id)
        {
            return false;
        }
        player.preload.ready = Some(ready);
        true
    }
}

impl Playback {
    /// 同步登记预载代次，调用方随后将任务送入阻塞线程
    pub fn prepare_next(
        &self,
        id: String,
        source: String,
        start_position: Option<f64>,
        stems: Option<StemWindow>,
    ) -> Result<PrepareNext> {
        if source.starts_with("http://") || source.starts_with("https://") {
            return Err(anyhow::anyhow!("预载音频必须先完成本地缓存"));
        }
        let start_position = start_position.unwrap_or(0.0);
        if !start_position.is_finite() || start_position < 0.0 {
            return Err(anyhow::anyhow!("预载起点必须是有限的非负秒数"));
        }
        // 先登记代次，保证紧接着的 stop/cancel 不会早于任务注册
        let mut player = self.inner.lock();
        player.preload.clear();
        let cancelled = Arc::new(AtomicBool::new(false));
        player.preload.id = Some(id.clone());
        player.preload.cancelled = Some(Arc::clone(&cancelled));
        Ok(PrepareNext {
            inner: Arc::clone(&self.inner),
            id,
            source,
            start_position,
            config: player.preload_config(),
            cover_dir: player.cover_cache_dir().map(String::from),
            cancelled,
            stems,
        })
    }

    /// 只取消匹配的预载和过渡
    pub fn cancel_prepared(&self, id: &str) {
        self.inner.lock().cancel_prepared(id);
    }
}
