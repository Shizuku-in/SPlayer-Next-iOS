use super::*;

impl Playback {
    /// 加载本地文件或网络地址，可指定预载标识和起点
    pub async fn load(
        &self,
        source: String,
        auto_play: bool,
        prepared_id: Option<String>,
        start_position: Option<f64>,
    ) -> Result<LoadResult> {
        self.load_at(source, auto_play, prepared_id, start_position, None)
            .await
    }

    /// 以指定位置准备解码并一次提交，恢复旧源时要求调用者仍拥有该代次
    pub(super) async fn load_at(
        &self,
        source: String,
        auto_play: bool,
        prepared_id: Option<String>,
        start_position: Option<f64>,
        expected_generation: Option<u64>,
    ) -> Result<LoadResult> {
        anyhow::ensure!(
            start_position.is_none_or(|p| p.is_finite() && p >= 0.0),
            "无效的播放起点"
        );
        info!(auto_play, remote = source.starts_with("http"), "加载音频源");

        let handle = HttpCancelHandle::new();
        let (
            prepared_playback,
            old_threads,
            token,
            load_token,
            cover_dir,
            normalization_enabled,
            device_id,
            output_generation,
            failure_callback,
            fallback_callback,
            exclusive_mode,
            fft,
            equalizer,
            tempo,
            pause_revision,
        ) = {
            let mut player = self.inner.lock();
            if expected_generation
                .is_some_and(|generation| !player.is_load_token_current(generation))
            {
                return superseded();
            }
            let prepared_playback = player
                .take_prepared(prepared_id.as_deref(), &source)
                .filter(|prepared| {
                    start_position.is_none_or(|start| start == prepared.start_position)
                });
            let (old_threads, token) = player.take_for_async_load(handle.clone());
            let output_generation = player.reserve_output_generation();
            let failure_callback = player.make_failure_callback(output_generation);
            let fallback_callback = player.make_fallback_callback(output_generation);
            let exclusive_mode = player.is_exclusive_mode();
            (
                prepared_playback,
                old_threads,
                token,
                player.load_token_handle(),
                player.cover_cache_dir().map(String::from),
                player.is_normalization_enabled(),
                player.selected_device().map(String::from),
                output_generation,
                failure_callback,
                fallback_callback,
                exclusive_mode,
                player.fft_handle(),
                player.equalizer_handle(),
                player.tempo_handle(),
                player.pause_revision(),
            )
        };

        let source_for_decoder = source.clone();

        let inner = Arc::clone(&self.inner);
        // 解码器及未提交结果均在阻塞线程释放，避免销毁 HTTP 运行时引发崩溃。
        tokio::task::spawn_blocking(move || {
            let result = (|| {
                if let Some(h) = old_threads.join_aux() {
                    let _ = h.join();
                }
                let mut prepared_playback = prepared_playback;
                let mut prepared = if prepared_playback.is_none() {
                    Some(decoder::prepare_decode(
                        &source_for_decoder,
                        cover_dir.as_deref(),
                        handle.clone(),
                    )?)
                } else {
                    None
                };
                if load_token.load(std::sync::atomic::Ordering::Acquire) != token {
                    return superseded();
                }
                let (rate, bits) = if let Some(ready) = &prepared_playback {
                    (
                        ready.metadata.original_sample_rate,
                        ready.metadata.bits_per_sample,
                    )
                } else {
                    let prepared = prepared.as_ref().unwrap();
                    (prepared.original_sample_rate(), prepared.bits_per_sample())
                };
                let output = output::AudioOutput::new(
                    device_id.as_deref(),
                    Some(rate),
                    Some(bits),
                    output_generation,
                    failure_callback,
                    exclusive_mode.then_some(&fallback_callback),
                )?;
                let buffer = prepared_playback
                    .as_ref()
                    .map(|ready| Arc::clone(&ready.shared));
                let (output, shared, playback) =
                    PlaybackHandle::prepare_with_buffer(output, fft, buffer)?;
                shared.set_normalization_enabled(normalization_enabled);
                if let Some(mut ready) = prepared_playback.take() {
                    if Arc::ptr_eq(&shared, &ready.shared) {
                        shared.set_preloading(false);
                        let decode_handle = ready.decoder.take().unwrap();
                        return Ok((
                            ready.metadata.clone(),
                            decode_handle,
                            shared,
                            output,
                            playback,
                            ready.cancel.clone(),
                            Arc::clone(&ready.equalizer),
                            Arc::clone(&ready.tempo),
                            Some(ready.start_position),
                        ));
                    }
                    // 独占回退或采样率改变后必须按最终设备格式重新解码
                    drop(ready);
                    prepared = Some(decoder::prepare_decode(
                        &source_for_decoder,
                        cover_dir.as_deref(),
                        handle,
                    )?);
                }
                if let (Some(prepared), Some(position)) = (&mut prepared, start_position) {
                    prepared.seek_start(position)?;
                }
                equalizer
                    .lock()
                    .set_output_format(output.sample_rate(), output.channels());
                equalizer.lock().reset_state();
                tempo
                    .lock()
                    .set_output_format(output.sample_rate(), output.channels());
                tempo.lock().reset();
                let (metadata, decode_handle, cancel) = decoder::start_prepared_decode(
                    prepared.unwrap(),
                    Arc::clone(&shared),
                    Arc::clone(&equalizer),
                    Arc::clone(&tempo),
                )?;
                Ok::<_, anyhow::Error>((
                    metadata,
                    decode_handle,
                    shared,
                    output,
                    playback,
                    cancel,
                    equalizer,
                    tempo,
                    start_position,
                ))
            })();

            let (
                metadata,
                decode_handle,
                shared,
                output,
                playback,
                cancel,
                equalizer,
                tempo,
                prepared_position,
            ) = match result {
                Ok(result) => result,
                Err(error) => {
                    let mut player = inner.lock();
                    if !player.is_load_token_current(token) {
                        return superseded();
                    }
                    player.clear_pending_load(token);
                    player.enter_paused_for_recovery();
                    return Err(error);
                }
            };

            let returned_meta = {
                let mut player = inner.lock();
                if player.is_load_token_current(token) {
                    player.replace_dsp(equalizer, tempo);
                }
                let auto_play = auto_play && pause_revision == player.pause_revision();
                player.commit_loaded(
                    token,
                    &source,
                    auto_play,
                    crate::player::LoadedPlayback {
                        start_position: prepared_position.unwrap_or(0.0),
                        metadata,
                        decode_handle,
                        shared,
                        output,
                        playback,
                        cancel,
                    },
                )?
            };

            match returned_meta {
                Some(metadata) => Ok(LoadResult {
                    metadata,
                    prepared_position,
                }),
                None => superseded(),
            }
        })
        .await
        .map_err(|e| anyhow::anyhow!("load task join error: {e}"))?
    }
}
