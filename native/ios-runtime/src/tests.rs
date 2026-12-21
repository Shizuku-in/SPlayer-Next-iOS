use super::*;
use std::path::Path;

fn launch(directory: &Path) -> (RuntimeHost, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    let config = Config {
        script: std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../ios/dist/ios-core.bundle.js"
        ))
        .unwrap(),
        database: directory.join("library.db"),
        documents: directory.to_owned(),
        notify: Arc::new(move |message| {
            tx.send(serde_json::from_str(message).unwrap()).unwrap();
        }),
        fixture: std::env::var("SPLAYER_IOS_FIXTURE").ok(),
    };
    let host = RuntimeHost::start(config).unwrap();
    assert_eq!(receive(&rx), json!({"type":"ready","version":4}));
    (host, rx)
}

fn receive(rx: &mpsc::Receiver<Value>) -> Value {
    rx.recv_timeout(Duration::from_secs(5)).unwrap()
}

fn send(host: &RuntimeHost, command: Value) {
    host.tx.send(Message::Command(command.to_string())).unwrap();
}

#[test]
#[ignore = "由 pnpm test:ios 构建业务包"]
fn migrates_old_library_and_reopens_it() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("library.db");
    let db = Connection::open(&file).unwrap();
    db.execute_batch(
        "CREATE TABLE tracks (id TEXT PRIMARY KEY, path TEXT, title TEXT, album TEXT);
      INSERT INTO tracks VALUES ('local','a.wav','原曲','专辑');
      CREATE TABLE lyric_match_cache(fingerprint TEXT);
      PRAGMA user_version=1;",
    )
    .unwrap();
    drop(db);
    for _ in 0..2 {
        let (host, rx) = launch(dir.path());
        send(&host, json!({"type":"scan"}));
        assert_eq!(receive(&rx), json!({"type":"library","titles":[]}));
        drop(host);
    }
    let db = Connection::open(file).unwrap();
    let title: String = db
        .query_row(
            "SELECT title, cue_start_ms, track, file_mtime FROM tracks",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(title, "原曲");
    db.prepare("SELECT extra FROM lyric_match_cache").unwrap();
}

#[test]
#[ignore = "由 pnpm test:ios 提供本地 NCM 测试服务"]
fn ncm_search_url_timeout_and_cancellation() {
    assert!(std::env::var("SPLAYER_IOS_FIXTURE")
        .unwrap()
        .starts_with("http://127.0.0.1:"));
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(&host, json!({"type":"search","id":1,"keywords":"声 音+"}));
    let result = receive(&rx);
    assert_eq!(
        result["body"]["result"]["songs"][0]["name"], "声 音+",
        "{result}"
    );
    send(&host, json!({"type":"songUrl","id":2,"songId":42}));
    let result = receive(&rx);
    assert_eq!(
        result["body"]["data"][0]["url"], "https://example.invalid/42",
        "{result}"
    );

    send(
        &host,
        json!({"type":"search","id":3,"keywords":"延迟","timeout":50}),
    );
    assert_eq!(
        receive(&rx),
        json!({"type":"search","id":3,"error":"timeout"})
    );
    send(&host, json!({"type":"search","id":4,"keywords":"延迟"}));
    send(&host, json!({"type":"cancel","id":4}));
    send(&host, json!({"type":"search","id":4,"keywords":"新曲"}));
    let result = receive(&rx);
    assert_eq!(
        result["body"]["result"]["songs"][0]["name"], "新曲",
        "{result}"
    );
    assert!(matches!(
        rx.recv_timeout(Duration::from_millis(400)),
        Err(mpsc::RecvTimeoutError::Timeout)
    ));
}

#[path = "../../audio-engine/src/tests/fixtures.rs"]
mod fixtures;

#[test]
#[ignore = "由 scripts/test-pipewire.sh --ios 提供隔离的音频输出"]
fn pipewire_queue_and_interruption_intent() {
    let dir = tempfile::tempdir().unwrap();
    let tone = fixtures::tone_file(48_000, "ios");
    std::fs::copy(&tone, dir.path().join("a.wav")).unwrap();
    std::fs::rename(tone, dir.path().join("b.wav")).unwrap();
    let (host, rx) = launch(dir.path());
    let state = || {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let event = rx
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .unwrap();
            if event["type"] != "position" {
                break event;
            }
        }
    };
    send(&host, json!({"type":"scan"}));
    assert_eq!(state()["titles"].as_array().unwrap().len(), 2);
    send(&host, json!({"type":"play"}));
    let first = state();
    assert_eq!(first["index"], 0, "{first}");
    assert_eq!(first["playing"], true);
    assert_eq!(first["duration"], 1000.0);
    let second = state();
    assert_eq!(second["index"], 1, "{second}");
    assert_eq!(second["playing"], true);
    send(&host, json!({"type":"interrupt"}));
    assert_eq!(state()["type"], "paused");
    send(&host, json!({"type":"resume","allowed":true}));
    assert_eq!(state()["playing"], true);
    send(&host, json!({"type":"interrupt"}));
    send(&host, json!({"type":"pause"}));
    send(&host, json!({"type":"resume","allowed":true}));
    assert_eq!(state()["type"], "paused");
    assert_eq!(state()["type"], "paused");
    send(&host, json!({"type":"route"}));
    let rebuilt = state();
    assert_eq!(rebuilt["index"], 1);
    assert_eq!(rebuilt["playing"], false);
    assert!(rebuilt["rate"].as_u64().unwrap() > 0);
    send(&host, json!({"type":"seek","position":250}));
    let seeked = state();
    assert_eq!(seeked["position"], 250.0);
    assert_eq!(seeked["playing"], false);
    send(&host, json!({"type":"play"}));
    assert_eq!(state()["playing"], true);
    send(&host, json!({"type":"interrupt"}));
    assert_eq!(state()["type"], "paused");
    send(&host, json!({"type":"resume","allowed":false}));
    send(&host, json!({"type":"route"}));
    assert_eq!(state()["playing"], false);
}
