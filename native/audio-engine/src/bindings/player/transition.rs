use super::*;
use crate::decoder::transition_source::MixEnvelope;

#[napi]
impl AudioPlayer {
    /// 在当前输出流中切换到已准备的下一曲
    /// @param id - 预载槽位标识
    /// @param source - 预载音源路径
    /// @param remainingSeconds - 当前曲目距离有效结束的墙钟秒数
    /// @param preference - 曲尾交接时机与淡化时长偏好
    /// @param nextEndSeconds - 下一曲的 CUE 结束位置
    /// @param currentEndSeconds - 当前曲目的 CUE 结束位置
    /// @param automix - 已验证的对拍交接计划，省略时使用交叉过渡
    /// @param gapless - 是否在源音频结束时直接接续
    /// @returns 成功交接时返回下一曲元信息，槽位失效时返回空值
    #[napi]
    #[allow(clippy::too_many_arguments)]
    pub async fn transition_to_prepared(
        &self,
        id: String,
        source: String,
        remaining_seconds: f64,
        preference: String,
        next_end_seconds: Option<f64>,
        current_end_seconds: Option<f64>,
        automix: Option<JsAutoMixPlan>,
        gapless: Option<bool>,
    ) -> Result<Option<JsMusicMetadata>> {
        let automix = automix.map(|plan| crate::player::AutoMixSettings {
            out_start: plan.out_start_seconds,
            in_start: plan.in_start_seconds,
            duration: plan.duration_seconds,
            rate: plan.outgoing_rate as f32,
            level_ratio: plan.level_ratio as f32,
            envelopes: plan
                .envelopes
                .iter()
                .map(|span| MixEnvelope {
                    start: (span.start_seconds / plan.duration_seconds) as f32,
                    end: (span.end_seconds / plan.duration_seconds) as f32,
                })
                .collect(),
        });
        self.core
            .transition_to_prepared(
                id,
                source,
                remaining_seconds,
                preference,
                next_end_seconds,
                current_end_seconds,
                automix,
                gapless,
            )
            .await
            .into_napi()
            .map(|meta| meta.map(Self::meta_to_js))
    }
}
