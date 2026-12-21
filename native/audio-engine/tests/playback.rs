//! 以不依赖 Node 的外部调用方验证共享播放接口
#![cfg(not(feature = "napi-binding"))]

use audio_engine::playback::{AudioErrorKind, Playback, PlayerState};

#[path = "../src/tests/fixtures.rs"]
mod fixtures;

#[test]
fn cancelled_jobs_cannot_replace_a_new_slot_with_the_same_id() {
    let player = Playback::new().unwrap();
    let source = fixtures::tone_file(48_000, "cancel");
    let prepare = || {
        player
            .prepare_next(
                "slot".into(),
                source.to_string_lossy().into_owned(),
                None,
                None,
            )
            .unwrap()
    };
    let stale = prepare();
    player.cancel_prepared("slot");
    let current = prepare();
    assert!(!stale.run().unwrap());
    assert!(current.run().unwrap());
    let pending = prepare();
    player.stop();
    assert!(!pending.run().unwrap());
    std::fs::remove_file(source).unwrap();
}

#[test]
#[ignore = "需要可用的音频输出设备，Linux 由 test-pipewire.sh 提供"]
fn load_seek_rebuild_and_consume_preloaded_audio() {
    let file = fixtures::tone_file(48_000, "external");
    let source = file.to_string_lossy().into_owned();
    let player = Playback::new().unwrap();
    let rt = tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap();
    rt.block_on(async {
        player
            .load(source.clone(), false, None, None)
            .await
            .unwrap();
        let first = player.generation();
        player.seek(0.3).await.unwrap();
        assert!(player.generation() > first);
        player.reinit_output().await.unwrap();
        let status = player.status();
        assert_eq!(status.state, PlayerState::Paused);
        assert!((status.position - 0.3).abs() < 0.01);
        let job = player
            .prepare_next("next".into(), source.clone(), Some(0.1), None)
            .unwrap();
        assert!(tokio::task::spawn_blocking(move || job.run())
            .await
            .unwrap()
            .unwrap());
        let loaded = player
            .load(source, true, Some("next".into()), None)
            .await
            .unwrap();
        assert_eq!(loaded.prepared_position, Some(0.1));
        assert_eq!(player.status().state, PlayerState::Playing);
        player.stop();
        let error = player.seek(0.0).await.unwrap_err();
        assert_eq!(AudioErrorKind::classify(&error), AudioErrorKind::Cancelled);
        assert_eq!(player.status().state, PlayerState::Stopped);
    });
    std::fs::remove_file(file).unwrap();
}
