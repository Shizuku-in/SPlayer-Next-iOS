//! FFmpeg 音频解码 + CPAL 播放 + FFT 频谱分析。
//! 桌面 NAPI 和原生宿主共用 playback 播放接口。

#[cfg(any(feature = "napi-binding", test))]
mod analysis;
#[cfg(feature = "napi-binding")]
mod bindings;
mod decoder;
mod dsp;
mod error;
#[cfg(feature = "napi-binding")]
mod logger;
pub mod metadata;
mod output;
pub mod playback;
mod player;
mod priority;
pub mod scanner;

#[cfg(test)]
mod tests;

#[cfg(feature = "napi-binding")]
pub use bindings::*;
