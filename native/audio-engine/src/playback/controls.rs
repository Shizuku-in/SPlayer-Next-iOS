use super::Playback;
use crate::dsp::equalizer::EQ_BAND_COUNT;

impl Playback {
    /// 设置缩略图缓存目录
    pub fn set_cover_cache_dir(&self, dir: String) {
        self.inner.lock().set_cover_cache_dir(dir);
    }

    /// 复制当前歌曲的原始封面
    pub fn cover_raw(&self) -> Option<Vec<u8>> {
        self.inner.lock().cover_raw().map(<[u8]>::to_vec)
    }

    /// 设置音量（0.0 ~ 1.0）
    pub fn set_volume(&self, volume: f32) {
        self.inner.lock().set_volume(volume);
    }

    /// 获取当前音量（0.0 ~ 1.0）
    pub fn volume(&self) -> f32 {
        self.inner.lock().volume()
    }

    /// 设置暂停/恢复时的渐变时长（毫秒），0 表示禁用渐变
    pub fn set_fade_duration(&self, duration_ms: u64) {
        self.inner.lock().set_fade_duration(duration_ms);
    }

    /// 获取当前渐变时长（毫秒）
    pub fn fade_duration(&self) -> u64 {
        self.inner.lock().fade_duration()
    }

    /// 启用/禁用 FFT 频谱推送（前端需要显示频谱时启用，不显示时禁用以节省性能）
    pub fn set_fft_enabled(&self, enabled: bool) {
        self.inner.lock().set_fft_enabled(enabled);
    }

    /// 获取 FFT 推送开关状态
    pub fn fft_enabled(&self) -> bool {
        self.inner.lock().fft_enabled()
    }

    /// 启用/禁用音量归一化（实时响度均衡）
    pub fn set_normalization_enabled(&self, enabled: bool) {
        self.inner.lock().set_normalization_enabled(enabled);
    }

    /// 获取音量归一化开关状态
    pub fn normalization_enabled(&self) -> bool {
        self.inner.lock().normalization_enabled()
    }

    /// 启用/禁用 10 频段均衡器
    pub fn set_equalizer_enabled(&self, enabled: bool) {
        self.inner.lock().set_equalizer_enabled(enabled);
    }

    /// 获取均衡器开关状态
    pub fn equalizer_enabled(&self) -> bool {
        self.inner.lock().equalizer_enabled()
    }

    /// 更新均衡器各频段增益（dB），长度必须为 10，范围 [-15, 15]
    pub fn set_equalizer_bands(&self, gains_db: &[f32]) {
        self.inner.lock().set_equalizer_bands(gains_db);
    }

    /// 获取均衡器各频段当前增益（dB）
    pub fn equalizer_bands(&self) -> [f32; EQ_BAND_COUNT] {
        self.inner.lock().equalizer_bands()
    }

    /// 设置前级增益（dB），范围 [-12, 12]
    pub fn set_preamp_gain(&self, preamp_db: f32) {
        self.inner.lock().set_preamp_gain(preamp_db);
    }

    /// 获取前级增益（dB）
    pub fn preamp_gain(&self) -> f32 {
        self.inner.lock().preamp_gain()
    }

    /// 设置播放速度（自动 clamp 到 [0.5, 2.0]）
    pub fn set_speed(&self, speed: f32) {
        self.inner.lock().set_speed(speed);
    }

    /// 获取当前播放速度
    pub fn speed(&self) -> f32 {
        self.inner.lock().speed()
    }

    /// 设置音调偏移（半音，自动 clamp 到 [-12, 12]）
    pub fn set_pitch(&self, semitones: i8) {
        self.inner.lock().set_pitch(semitones);
    }

    /// 获取当前音调（半音）
    pub fn pitch(&self) -> i8 {
        self.inner.lock().pitch()
    }

    /// 设置"音调同步"开关（true = 变速保音调）
    pub fn set_pitch_sync(&self, sync: bool) {
        self.inner.lock().set_pitch_sync(sync);
    }

    /// 获取"音调同步"开关状态
    pub fn pitch_sync(&self) -> bool {
        self.inner.lock().pitch_sync()
    }

    /// 获取 FFT 频谱数据（128 个频段，值域 0.0 ~ 1.0）
    pub fn fft_data(&self) -> (Vec<f32>, Vec<f32>) {
        self.inner.lock().fft_data()
    }
}
