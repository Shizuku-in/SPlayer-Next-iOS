use super::*;
use std::path::Path;

fn launch(directory: &Path) -> (RuntimeHost, mpsc::Receiver<Value>) {
    launch_with_folder(directory, None)
}

fn launch_with_folder(
    directory: &Path,
    access: Option<files::Access>,
) -> (RuntimeHost, mpsc::Receiver<Value>) {
    let (tx, rx) = mpsc::channel();
    let config = Config {
        script: std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../ios/dist/ios-core.bundle.js"
        ))
        .unwrap(),
        cache: directory.join("Cache"),
        access,
        database: directory.join("library.db"),
        documents: directory.to_owned(),
        notify: Arc::new(move |message| {
            let _ = tx.send(serde_json::from_str(message).unwrap());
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
        send(&host, browse("local", ""));
        assert_eq!(receive(&rx)["tracks"], json!([]));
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

fn browse(view: &str, query: &str) -> Value {
    json!({"type":"browse","view":view,"query":query,"request":"p1","offset":0})
}

#[test]
#[ignore = "由 pnpm test:ios 提供本地协议测试服务"]
fn remote_library_and_cancellation() {
    let origin = std::env::var("SPLAYER_IOS_FIXTURE").unwrap();
    assert!(origin.starts_with("http://127.0.0.1:"));
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(&host, browse("netease", "延迟"));
    send(&host, browse("netease", "声 音+"));
    let page = receive(&rx);
    assert_eq!(page["tracks"][0]["title"], "声 音+", "{page}");
    assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
    for kind in ["navidrome", "jellyfin", "emby"] {
        let accounts = json!({"cookie":"MUSIC_U=fixture-only","server":{"id":"server","type":kind,"name":"Server","url":origin,"username":"test","password":"fixture-only","mediaRevision":1}});
        send(&host, json!({"type":"configure","accounts":accounts}));
        let state = receive(&rx);
        assert_eq!(state["server"], "Server");
        assert!(!state.to_string().contains("fixture-only"));
        send(&host, browse("streaming", ""));
        let page = receive(&rx);
        assert_eq!(page["tracks"][0]["title"], "远端", "{kind}: {page}");
        assert!(!page.to_string().contains("fixture-only"));
        assert!(!page.to_string().contains(&origin));
    }
}

/// 经实际业务包和原生请求边界走通首页、歌手专辑跳转、分类翻页和返回
#[test]
#[ignore = "由 pnpm test:ios 提供本地协议测试服务"]
fn discovery_navigation_and_pagination() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"configure","accounts":{"cookie":"MUSIC_U=fixture-only"}}),
    );
    receive(&rx);
    let open = |target: &Value| {
        let mut cmd = browse("detail", "");
        cmd["target"] = target.clone();
        send(&host, cmd);
        receive(&rx)
    };
    send(&host, browse("home", ""));
    assert_eq!(receive(&rx)["pending"], true);
    let home = receive(&rx);
    assert_eq!(home["home"]["featured"], "daily", "{home}");
    assert_eq!(home["cards"].as_array().unwrap().len(), 3);
    assert!(!home.to_string().contains("https://"));
    let artist = open(&home["tracks"][0]["links"][0]);
    assert_eq!(artist["header"]["title"], "歌手", "{artist}");
    let album = open(&artist["cards"][0]);
    assert_eq!(album["tracks"][0]["title"], "第一首", "{album}");
    let playlist = open(&home["cards"][0]);
    assert_eq!(playlist["tracks"][0]["id"], "42", "{playlist}");
    assert_eq!(playlist["tracks"][1]["id"], "41");
    let mut search = browse("netease", "专辑");
    search["category"] = json!("album");
    send(&host, search.clone());
    let first = receive(&rx);
    assert_eq!(first["total"], 31);
    let mut more = search.clone();
    more["offset"] = json!(30);
    more["revision"] = first["revision"].clone();
    send(&host, more);
    let second = receive(&rx);
    assert_eq!(second["cards"][0]["title"], "专辑30", "{second}");
    open(&first["cards"][0]);
    search["restore"] = first["revision"].clone();
    send(&host, search);
    assert_eq!(receive(&rx)["cards"].as_array().unwrap().len(), 31);
    for (source, kind, title) in [
        ("qqmusic", "playlist", "QM 单曲"),
        ("kugou", "album", "KG 单曲"),
    ] {
        let mut search = browse(source, "关键字");
        search["category"] = json!(kind);
        send(&host, search);
        let page = receive(&rx);
        assert_eq!(page["cards"][0]["id"], "89", "{page}");
        let data = open(&page["cards"][0]);
        assert_eq!(data["tracks"][0]["title"], title, "{source} {data}");
    }
}

#[path = "../../audio-engine/src/tests/fixtures.rs"]
mod fixtures;

#[test]
#[ignore = "由 pnpm test:ios 构建业务包"]
fn thumbnail_requires_current_library_revision() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("cover.wav");
    std::fs::rename(fixtures::tone_file(48000, "cover"), &path).unwrap();
    audio_engine::metadata::write_tags(&audio_engine::metadata::TagWriteRequest {
        path: path.to_str().unwrap().into(),
        cover: Some(include_bytes!("../../../src/assets/images/song.jpg").to_vec()),
        ..Default::default()
    })
    .unwrap();
    let (host, rx) = launch(dir.path());
    send(&host, browse("local", ""));
    let page = receive(&rx);
    assert_eq!(page["tracks"][0]["thumbnail"], "cache://list/local/1/0");
    let request = json!({"type":"thumbnail","request":"cover","revision":page["revision"],"view":"local","index":0});
    send(&host, request.clone());
    let data = receive(&rx);
    assert!(STANDARD
        .decode(data["data"].as_str().unwrap())
        .unwrap()
        .starts_with(&[0xff, 0xd8]));
    send(&host, browse("favorites", ""));
    receive(&rx);
    send(&host, request);
    assert_eq!(receive(&rx)["data"], Value::Null);
}

/// 预载后插播应保留原队列和重复歌曲各自的身份
#[test]
#[ignore = "由 scripts/test-pipewire.sh --ios 提供隔离的音频输出"]
fn pipewire_insert_next_from_library() {
    let dir = tempfile::tempdir().unwrap();
    let tone = fixtures::tone_file(48_000, "next");
    for name in ["a.wav", "b.wav", "c.wav"] {
        std::fs::copy(&tone, dir.path().join(name)).unwrap();
    }
    let (host, rx) = launch(dir.path());
    send(&host, browse("local", ""));
    let page = receive(&rx);
    let edit = |kind: &str, index: usize| {
        send(
            &host,
            json!({"type":kind,"view":"local","index":index,"revision":page["revision"]}),
        )
    };
    edit("select", 0);
    let first = wait_event(&rx, |e| e["playing"] == true);
    edit("playNext", 2);
    let state = wait_event(&rx, |e| e["count"] == 4);
    assert_eq!(first["current"], state["current"]);
    let next = wait_event(&rx, |e| e["playing"] == true && e["index"] == 1);
    assert_eq!(next["current"]["id"], page["tracks"][2]["id"]);
    send(&host, browse("queue", ""));
    let queue = wait_event(&rx, |e| e["type"] == "page");
    let tracks = &queue["tracks"];
    assert_eq!(tracks[2]["id"], page["tracks"][1]["id"]);
    assert_ne!(tracks[1]["entryId"], tracks[3]["entryId"]);
}

fn wait_event(rx: &mpsc::Receiver<Value>, matches: impl Fn(&Value) -> bool) -> Value {
    let deadline = Instant::now() + Duration::from_secs(6);
    let mut last = Value::Null;
    loop {
        let event = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .unwrap_or_else(|_| panic!("最后的事件 {last}"));
        if matches(&event) {
            return event;
        }
        if event["type"] != "position" {
            last = event;
        }
    }
}

#[test]
#[ignore = "由 scripts/test-pipewire.sh --ios 提供隔离的音频输出"]
fn pipewire_queue_and_interruption_intent() {
    let dir = tempfile::tempdir().unwrap();
    let tone = fixtures::tone_file(48_000, "ios");
    std::fs::copy(&tone, dir.path().join("a.wav")).unwrap();
    std::fs::rename(tone, dir.path().join("b.wav")).unwrap();
    std::fs::write(dir.path().join("a.lrc"), "[00:00.00]测试歌词").unwrap();
    let (host, rx) = launch(dir.path());
    send(&host, browse("local", ""));
    let page = receive(&rx);
    assert_eq!(page["tracks"].as_array().unwrap().len(), 2);
    send(
        &host,
        json!({"type":"select","view":"local","index":0,"revision":page["revision"]}),
    );
    let lyric = wait_event(&rx, |e| e["type"] == "lyric");
    assert_eq!(lyric["text"], "[00:00.00]测试歌词");
    let playing = || wait_event(&rx, |e| e["playing"] == true);
    let state = || wait_event(&rx, |e| e["type"] == "state" && e["loading"] == false);
    let first = playing();
    assert_eq!(first["index"], 0);
    assert_eq!(first["duration"], 1000.0);
    let second = playing();
    assert_eq!(second["index"], 1);
    send(&host, json!({"type":"interrupt"}));
    assert_eq!(state()["playing"], false);
    send(&host, json!({"type":"resume","allowed":true}));
    assert_eq!(playing()["index"], 1);
    send(&host, json!({"type":"interrupt"}));
    send(&host, json!({"type":"pause"}));
    send(&host, json!({"type":"resume","allowed":true}));
    assert_eq!(state()["playing"], false);
    assert_eq!(state()["playing"], false);
    send(&host, json!({"type":"route"}));
    let rebuilt = state();
    assert_eq!(rebuilt["playing"], false);
    assert!(rebuilt["rate"].as_u64().unwrap() > 0);
    send(&host, json!({"type":"seek","position":250}));
    let seeked = wait_event(&rx, |e| e["position"] == 250.0);
    assert_eq!(seeked["playing"], false);
    send(&host, json!({"type":"play"}));
    playing();
    send(&host, json!({"type":"interrupt"}));
    send(&host, json!({"type":"resume","allowed":false}));
    assert_eq!(state()["playing"], false);
    send(&host, json!({"type":"favorite"}));
    assert_eq!(state()["favorite"], true);
    send(
        &host,
        json!({"type":"append","index":1,"view":"local","revision":page["revision"]}),
    );
    assert_eq!(state()["count"], 3);
    send(
        &host,
        json!({"type":"remove","index":0,"view":"queue","revision":second["queueRevision"]}),
    );
    assert_eq!(state()["count"], 3);
    send(&host, browse("queue", ""));
    let entries = wait_event(&rx, |e| e["type"] == "page");
    assert_ne!(
        entries["tracks"][1]["entryId"],
        entries["tracks"][2]["entryId"]
    );
    send(&host, json!({"type":"mode","mode":"shuffle"}));
    assert_eq!(state()["current"], second["current"]);
    send(&host, json!({"type":"mode","mode":"list"}));
    assert_eq!(state()["index"], 1);
    send(&host, json!({"type":"seek","position":350}));
    wait_event(&rx, |e| e["position"] == 350.0);
    send(&host, json!({"type":"snapshot"}));
    assert_eq!(state()["position"], 350.0);
    drop(host);
    let (host, rx) = launch(dir.path());
    send(&host, json!({"type":"snapshot"}));
    let restored = receive(&rx);
    assert_eq!(restored["playing"], false);
    assert_eq!(restored["current"], second["current"]);
    assert_eq!(restored["position"], 350.0);
    assert_eq!(restored["favorite"], true);
    send(&host, browse("history", ""));
    assert_eq!(wait_event(&rx, |e| e["type"] == "page")["total"], 2);
}

#[test]
#[ignore = "使用隔离音频输出和本机 HTTP 协议服务"]
fn pipewire_remote_playback_and_credentials() {
    let origin = std::env::var("SPLAYER_IOS_FIXTURE").unwrap();
    assert!(origin.starts_with("http://127.0.0.1:"));
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    for kind in ["netease", "navidrome", "jellyfin", "emby"] {
        let view = if kind == "netease" {
            "netease"
        } else {
            "streaming"
        };
        let server = json!({"id":kind,"type":kind,"name":kind,"url":origin,"username":"test","password":"fixture-only","mediaRevision":1});
        send(
            &host,
            json!({"type":"configure","accounts":{"server":server,"cookie":"MUSIC_U=fixture-only; __csrf=test","report":kind=="netease"}}),
        );
        wait_event(&rx, |e| e["type"] == "state");
        send(&host, browse(view, "测试"));
        let page = wait_event(&rx, |e| e["type"] == "page");
        send(
            &host,
            json!({"type":"select","view":view,"index":0,"revision":page["revision"]}),
        );
        let status = wait_event(&rx, |e| e["type"] == "state" && e["loading"] == false);
        assert_eq!(status["playing"], true, "{kind} {status}");
        assert_eq!(status["duration"], 1000.0);
        assert!(!status.to_string().contains("fixture-only"));
        send(&host, json!({"type":"pause"}));
        wait_event(&rx, |e| e["playing"] == false);
    }
    drop(host);
    let db = Connection::open(dir.path().join("library.db")).unwrap();
    let persisted: String = db
        .query_row("SELECT group_concat(value) FROM ios_state", [], |r| {
            r.get(0)
        })
        .unwrap();
    for forbidden in [
        "fixture-only",
        "ApiKey=",
        "api_key=",
        "/rest/stream",
        "audio.music.126.net",
    ] {
        assert!(!persisted.contains(forbidden));
    }
}

/// 选择当前页面的第一首，等待真实解码结果
fn select_first(host: &RuntimeHost, rx: &mpsc::Receiver<Value>, view: &str, query: &str) -> Value {
    send(host, browse(view, query));
    let page = wait_event(rx, |e| e["type"] == "page" || e["type"] == "error");
    assert_eq!(page["total"], 1, "{page}");
    send(
        host,
        json!({"type":"select","view":view,"index":0,"revision":page["revision"]}),
    );
    wait_event(rx, |e| e["type"] == "state" && e["loading"] == false)
}

#[test]
#[ignore = "使用本机网关验证两种账号的登录续期、音质与离线隔离"]
fn pipewire_accounts_quality_and_offline() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    let accounts = json!({"login":"first","qqmusic":"uin=42; qm_keyst=old","kugou":"dfid=device; userid=42; token=old","scopes":{"kugou":"A","qqmusic":"B"}});
    send(&host, json!({"type":"configure","accounts":accounts}));
    send(&host, json!({"type":"network","cellular":true}));
    assert_eq!(wait_event(&rx, |e| e["cellular"] == true)["quality"], "sq");
    for view in ["qqmusic", "kugou"] {
        let state = select_first(&host, &rx, view, "测试");
        assert_eq!(state["playing"], true, "{view} {state}");
        assert_eq!(state["current"]["source"], view);
        assert!(!state.to_string().contains("fresh"));
        send(&host, json!({"type":"pause"}));
        wait_event(&rx, |e| e["playing"] == false);
        let entry = &state["current"]["entryId"];
        for action in ["download", "cache", "clearCache"] {
            send(&host, json!({"type":action,"entryId":entry}));
            let status = wait_event(&rx, |e| e["type"] == "state" && e["transfer"].is_null());
            assert_eq!(status["downloaded"], true, "{status}");
            assert_eq!(status["cached"], action == "cache", "{status}");
        }
    }
    drop(host);
    let (host, rx) = launch(dir.path());
    // 禁用所有可取链的登录，只有落盘的媒体可用
    send(
        &host,
        json!({"type":"configure","accounts":{"scopes":{"kugou":"A","qqmusic":"other"}}}),
    );
    let state = select_first(&host, &rx, "downloads", "");
    assert_eq!(state["playing"], true, "{state}");
    assert_eq!(state["current"]["source"], "kugou");
    send(
        &host,
        json!({"type":"deleteDownload","entryId":state["current"]["entryId"]}),
    );
    wait_event(&rx, |e| e["downloaded"] == false);
    send(&host, browse("downloads", ""));
    assert_eq!(wait_event(&rx, |e| e["type"] == "page")["total"], 0);
}

#[test]
#[ignore = "验证插件取链、错误隔离和超时后的播放控制"]
fn pipewire_plugin_limits() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    let install = |script: &str| {
        std::fs::write(
            dir.path().join("plugin.json"),
            json!({"id":"test","domains":["audio.music.126.net"],"script":script}).to_string(),
        )
        .unwrap();
        send(&host, json!({"type":"plugin","id":"test"}));
    };
    install(
        r#"lx.on('request', ({info}) => {
      if (typeof __splayerHost.sql !== 'undefined' || info.musicInfo.songmid !== '43') throw Error();
      return 'https://audio.music.126.net/42'
    }); lx.send('inited',{sources:{wy:{actions:['musicUrl'],qualitys:['320k']}}})"#,
    );
    let state = select_first(&host, &rx, "netease", "插件");
    assert_eq!(state["playing"], true, "{state}");
    send(&host, json!({"type":"pause"}));
    wait_event(&rx, |e| e["playing"] == false);
    install("while(true) {}");
    send(&host, browse("netease", "正常"));
    let page = wait_event(&rx, |e| e["type"] == "page");
    send(
        &host,
        json!({"type":"select","view":"netease","index":0,"revision":page["revision"]}),
    );
    wait_event(&rx, |e| e["loading"] == true);
    std::thread::sleep(Duration::from_millis(100));
    send(&host, json!({"type":"snapshot"}));
    assert_eq!(wait_event(&rx, |e| e["type"] == "state")["loading"], true);
    wait_event(&rx, |e| e["playing"] == true);
    install("new Uint8Array(32*1024*1024)");
    let state = select_first(&host, &rx, "netease", "正常");
    assert_eq!(state["playing"], true, "{state}");
}

#[test]
#[ignore = "目录授权撤销后须停止旧曲目并允许恢复关联"]
fn pipewire_directory_revocation() {
    use std::ffi::{c_char, CStr};
    use std::sync::atomic::{AtomicUsize, Ordering};
    static REFERENCES: AtomicUsize = AtomicUsize::new(0);
    extern "C" fn access(id: *const c_char, path: *mut c_char, size: usize) -> bool {
        if path.is_null() {
            REFERENCES.fetch_sub(1, Ordering::SeqCst);
            return true;
        }
        let id = unsafe { CStr::from_ptr(id) }.to_bytes_with_nul();
        if id.len() > size {
            return false;
        }
        unsafe { std::ptr::copy_nonoverlapping(id.as_ptr(), path.cast(), id.len()) };
        REFERENCES.fetch_add(1, Ordering::SeqCst);
        true
    }
    let dir = tempfile::tempdir().unwrap();
    let external = tempfile::tempdir().unwrap();
    std::fs::rename(
        fixtures::tone_file(48000, "external"),
        external.path().join("music.wav"),
    )
    .unwrap();
    let (host, rx) = launch_with_folder(dir.path(), Some(access));
    let authorise = json!({"type":"directory","id":external.path(),"name":"测试"});
    send(&host, authorise.clone());
    let state = select_first(&host, &rx, "external", "");
    assert_eq!(state["playing"], true, "{state}");
    assert_eq!(REFERENCES.load(Ordering::SeqCst), 1);
    send(&host, json!({"type":"favorite"}));
    wait_event(&rx, |e| e["favorite"] == true);
    send(&host, json!({"type":"directory","id":"","name":""}));
    assert_eq!(wait_event(&rx, |e| e["folder"] == "")["playing"], false);
    assert_eq!(REFERENCES.load(Ordering::SeqCst), 0);
    send(&host, authorise);
    let restored = select_first(&host, &rx, "external", "");
    assert_eq!(state["current"]["id"], restored["current"]["id"]);
    assert_eq!(restored["favorite"], true);
}
