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
        if kind == "navidrome" {
            send(&host, browse("streaming", "album"));
            let albums = receive(&rx);
            assert_eq!(albums["cards"][0]["title"], "服务器专辑", "{albums}");
            assert!(!albums.to_string().contains("private-id"));
            let mut detail = browse("detail", "");
            detail["target"] = albums["cards"][0].clone();
            send(&host, detail);
            assert_eq!(receive(&rx)["tracks"][0]["title"], "专辑曲目");
        }
    }
}

/// 验证个人接口真实请求边界、红心歌单保护和切换账号后的旧版本隔离
#[test]
#[ignore = "由 pnpm test:ios 提供本地协议测试服务"]
fn personal_library_permissions() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"configure","accounts":{"cookie":"MUSIC_U=fixture-only; __csrf=test"}}),
    );
    let state = receive(&rx);
    let page = |section: &str| {
        send(&host, browse("personal", section));
        let result = wait_event(&rx, |event| event["type"] != "state");
        assert_eq!(result["profile"]["name"], "测试用户", "{result}");
        assert!(!result.to_string().contains("https://"));
        result
    };
    let manage = |page: &Value, action: &str, row: Option<u32>, value: &str| {
        let mut cmd = json!({"type":"manage","action":action,"request":"edit","accountRevision":state["accountRevision"],"view":page["view"],"revision":page["revision"],"value":value});
        if let Some(index) = row {
            cmd["row"] = json!(index);
        }
        send(&host, cmd);
        wait_event(&rx, |event| event["type"] == "managed")
    };
    let liked = page("liked");
    assert_eq!(liked["tracks"][0]["id"], "42");
    let menu = manage(&liked, "inspect", Some(0), "");
    assert_eq!(menu["options"]["liked"], true, "{menu}");
    assert_eq!(menu["options"]["playlists"].as_array().unwrap().len(), 1);
    assert!(manage(&liked, "add", Some(0), "88")["error"].is_string());
    assert!(manage(&liked, "add", Some(0), "89")["error"].is_null());
    assert!(manage(&liked, "unlikeSong", Some(0), "")["error"].is_null());
    assert!(manage(&liked, "deleteCloud", Some(0), "")["error"].is_string());
    let cloud = page("cloud");
    assert_eq!(cloud["profile"]["used"], 123);
    assert_eq!(cloud["tracks"][0]["title"], "第一首");
    assert!(manage(&cloud, "deleteCloud", Some(0), "")["error"].is_null());
    assert!(manage(&liked, "unlikeSong", Some(0), "")["error"].is_string());
    assert_eq!(page("saved")["cards"][0]["id"], "90");
    let created = page("created");
    assert_eq!(created["cards"][0]["id"], "89");
    assert!(manage(&created, "create", None, "测试")["error"].is_null());
    let mut detail = browse("detail", "");
    detail["target"] = created["cards"][0].clone();
    send(&host, detail);
    let list = wait_event(&rx, |event| event["type"] == "page");
    assert_eq!(manage(&list, "inspect", None, "")["options"]["owned"], true);
    assert!(manage(&list, "rename", None, "新名字")["error"].is_null());
    // 业务拒绝不能被 HTTP 成功状态覆盖
    assert!(manage(&list, "delete", None, "")["error"].is_string());
    send(&host, json!({"type":"configure","accounts":{}}));
    assert!(manage(&list, "rename", None, "旧账号")["error"].is_string());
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
    let account = receive(&rx);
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
    let cards = home["cards"].as_array().unwrap();
    assert_eq!(cards.iter().filter(|card| card["radar"] == true).count(), 7);
    assert_eq!(cards[0]["title"], "专属歌单");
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
        send(
            &host,
            json!({"type":"comments","request":"row","view":"detail","revision":data["revision"],"row":0,"source":source,"tab":"hot","pageNumber":1,"accountRevision":account["accountRevision"]}),
        );
        let result = receive(&rx);
        let comments = &result["data"];
        if source == "qqmusic" {
            assert_eq!(comments["list"][0]["text"], "QM 热评", "{result}");
            assert_eq!(comments["nextCursor"], "next");
        } else {
            assert_eq!(comments["list"][0]["text"], "KG 热评", "{result}");
        }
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

/// 从未发布的本地分页筛选，反选排除项后校验收藏顺序和过期行号
#[test]
#[ignore = "由 pnpm test:ios 构建业务包"]
fn list_snapshot_and_batch_selection() {
    let dir = tempfile::tempdir().unwrap();
    let tone = fixtures::tone_file(48_000, "batch");
    for i in 0..85 {
        std::fs::copy(&tone, dir.path().join(format!("track{i:02}.wav"))).unwrap();
    }
    let (host, rx) = launch(dir.path());
    send(&host, browse("local", ""));
    let page = receive(&rx);
    assert_eq!(page["tracks"].as_array().unwrap().len(), 80);
    let mut arrange = browse("local", "");
    arrange["revision"] = page["revision"].clone();
    arrange["order"] = json!({"field":"title","desc":true,"word":"TRACK8"});
    send(&host, arrange);
    let sorted = receive(&rx);
    assert_eq!(sorted["total"], 5);
    assert_eq!(sorted["tracks"][0]["title"], "track84");
    let mut batch = json!({"type":"batch","action":"favorite","view":"local","all":true,"indices":[1],"revision":page["revision"],"request":"batch"});
    send(&host, batch.clone());
    assert!(receive(&rx)["error"].is_string());
    batch["revision"] = sorted["revision"].clone();
    for _ in 0..2 {
        send(&host, batch.clone());
        assert!(wait_event(&rx, |e| e["type"] == "managed")["error"].is_null());
    }
    send(&host, browse("favorites", ""));
    let favorites = receive(&rx);
    assert_eq!(favorites["total"], 4);
    assert_eq!(favorites["tracks"][1]["title"], "track82");
}

/// 联想不能覆盖已加载的搜索快照，分页重新排序后遵守下载上限
#[test]
#[ignore = "由 pnpm test:ios 提供本地协议测试服务"]
fn suggestions_paging_and_batch_limit() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"preference","key":"wifiOnly","value":true}),
    );
    send(&host, json!({"type":"network","cellular":true}));
    send(&host, browse("netease", "多页"));
    let first = wait_event(&rx, |e| e["type"] == "page");
    assert_eq!(first["loaded"], 30);
    send(
        &host,
        json!({"type":"suggest","source":"netease","query":"歌手","request":"s"}),
    );
    let hints = receive(&rx);
    assert_eq!(hints["items"].as_array().unwrap().len(), 4);
    assert!(hints["items"][2].get("cover").is_none());
    let mut cmd = browse("netease", "多页");
    cmd["revision"] = first["revision"].clone();
    cmd["order"] = json!({"field":"title","desc":true,"word":""});
    send(&host, cmd);
    let sorted = receive(&rx);
    assert_eq!(sorted["tracks"][0]["title"], "曲目29");
    let mut more = browse("netease", "多页");
    more["offset"] = sorted["loaded"].clone();
    more["revision"] = sorted["revision"].clone();
    send(&host, more);
    let page = receive(&rx);
    assert_eq!(page["tracks"][0]["title"], "曲目54");
    send(
        &host,
        json!({"type":"batch","action":"download","request":"batch","view":"netease","revision":page["revision"],"all":true,"indices":[]}),
    );
    let tasks = receive(&rx);
    assert_eq!(tasks["tasks"].as_array().unwrap().len(), 50);
    assert_eq!(tasks["tasks"][0]["title"], "曲目54");
    assert_eq!(receive(&rx)["options"]["queued"], 50);
    for word in ["歌手", "专辑", "歌手"] {
        send(
            &host,
            json!({"type":"searchHistory","action":"add","word":word}),
        );
        receive(&rx);
    }
    drop(host);
    let (host, rx) = launch(dir.path());
    send(&host, json!({"type":"snapshot"}));
    assert_eq!(receive(&rx)["searchHistory"], json!(["歌手", "专辑"]));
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
    send(
        &host,
        json!({"type":"move","view":"queue","revision":queue["revision"],"index":1,"to":3}),
    );
    let moved = wait_event(&rx, |e| e["index"] == 3);
    assert_eq!(moved["current"]["entryId"], tracks[1]["entryId"]);
    send(
        &host,
        json!({"type":"clearQueue","revision":queue["revision"]}),
    );
    assert_eq!(wait_event(&rx, |e| e["type"] == "state")["count"], 4);
    send(
        &host,
        json!({"type":"clearQueue","revision":moved["queueRevision"]}),
    );
    let stopped = wait_event(&rx, |e| e["count"] == 0);
    assert_eq!(stopped["playing"], false);
    drop(host);
    let (host, rx) = launch(dir.path());
    send(&host, json!({"type":"snapshot"}));
    assert!(receive(&rx)["current"].is_null());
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
    std::fs::write(dir.path().join("a.ttml"), "<tt><body>").unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"preference","key":"preloadNextTrack","value":true}),
    );
    wait_event(&rx, |e| e["preferences"]["preloadNextTrack"] == true);
    send(&host, browse("local", ""));
    let page = receive(&rx);
    assert_eq!(page["tracks"].as_array().unwrap().len(), 2);
    send(
        &host,
        json!({"type":"select","view":"local","index":0,"revision":page["revision"]}),
    );
    let lyric = wait_event(&rx, |e| e["type"] == "lyric");
    assert_eq!(lyric["text"], "<tt><body>");
    assert_eq!(lyric["fallback"], "[00:00.00]测试歌词");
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
    send(&host, browse("stats", ""));
    let ranking = wait_event(&rx, |e| e["type"] == "page");
    assert_eq!(ranking["stats"]["plays"], 2, "{ranking}");
    assert_eq!(ranking["tracks"][0]["plays"], 1);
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

/// 错误按引擎代次归属，同曲重取链接只保留一轮统计
#[test]
#[ignore = "使用隔离音频输出和本机 HTTP 协议服务"]
fn pipewire_expired_link_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    let first = select_first(&host, &rx, "netease", "正常");
    let fail = |state: &Value| {
        host.tx
            .send(Message::Audio(
                "sourceError",
                state["generation"].as_u64().unwrap(),
                320.0,
                Some("[HttpStatus:403]".to_owned()),
            ))
            .unwrap();
    };
    fail(&first);
    let recovered = wait_event(&rx, |e| e["playing"] == true);
    assert_eq!(recovered["current"]["entryId"], first["current"]["entryId"]);
    assert_ne!(recovered["generation"], first["generation"]);
    assert!(
        (recovered["position"].as_f64().unwrap() - 320.0).abs() < 30.0,
        "{recovered}"
    );
    fail(&first);
    send(&host, json!({"type":"snapshot"}));
    let state = wait_event(&rx, |e| e["type"] == "state");
    assert_eq!(state["playing"], true, "{state}");
    fail(&recovered);
    let stopped = wait_event(&rx, |e| e["type"] == "state");
    assert_eq!(stopped["loading"], false, "{stopped}");
    assert_eq!(stopped["playing"], false);
    assert_eq!(stopped["position"], 320.0);
    send(&host, browse("stats", ""));
    assert_eq!(
        wait_event(&rx, |e| e["type"] == "page")["stats"]["plays"],
        1
    );
}

/// 暂停撤销待执行的跳曲，手动重试后可继续到下一首
#[test]
#[ignore = "使用隔离音频输出和本机 HTTP 协议服务"]
fn pipewire_skip_intent() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(&host, browse("netease", "接力"));
    let page = wait_event(&rx, |e| e["type"] == "page");
    send(
        &host,
        json!({"type":"select","view":"netease","index":0,"revision":page["revision"]}),
    );
    wait_event(&rx, |e| e["loading"] == true && e["error"] != "");
    send(&host, json!({"type":"pause"}));
    let paused = wait_event(&rx, |e| e["loading"] == false);
    assert_eq!(paused["index"], 0);
    std::thread::sleep(Duration::from_millis(1100));
    send(&host, json!({"type":"snapshot"}));
    let state = wait_event(&rx, |e| e["type"] == "state");
    assert_eq!(state["index"], 0, "{state}");
    assert_eq!(state["playing"], false);
    send(&host, json!({"type":"play"}));
    assert_eq!(wait_event(&rx, |e| e["playing"] == true)["index"], 1);
    send(
        &host,
        json!({"type":"preference","key":"skipUnavailable","value":false}),
    );
    send(&host, json!({"type":"previous"}));
    let stopped = wait_event(&rx, |e| e["index"] == 0 && e["error"] != "");
    assert_eq!(stopped["loading"], false, "{stopped}");
    assert_eq!(stopped["playing"], false);
}

/// 同一首歌重开音源不能重记播放，歌词预览不能提前写入
#[test]
#[ignore = "使用隔离音频输出和本机 HTTP 协议服务"]
fn pipewire_player_tools() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    let playing = select_first(&host, &rx, "netease", "原曲");
    assert_eq!(playing["playing"], true, "{playing}");
    let id = &playing["current"]["entryId"];
    send(&host, json!({"type":"pause"}));
    wait_event(&rx, |e| e["playing"] == false);
    send(&host, json!({"type":"seek","position":300}));
    wait_event(&rx, |e| e["position"] == 300.0);
    send(
        &host,
        json!({"type":"quality","quality":"lossless","entryId":id}),
    );
    let switched = wait_event(&rx, |e| {
        e["requestedQuality"] == "lossless" && e["loading"] == false
    });
    assert_eq!(switched["playing"], false);
    assert_eq!(switched["position"], 300.0);
    assert_eq!(switched["current"], playing["current"]);
    send(
        &host,
        json!({"type":"lyricSearch","entryId":id,"source":"netease","query":"候选","request":"search"}),
    );
    let results = wait_event(&rx, |e| e["request"] == "search");
    assert_eq!(results["items"][0]["title"], "候选", "{results}");
    let choose = |action: &str| {
        send(
            &host,
            json!({"type":action,"entryId":id,"index":0,"request":"choice","search":"search"}),
        );
        wait_event(&rx, |e| e["request"] == "choice")
    };
    assert!(choose("lyricApply")["error"].is_string());
    let preview = choose("lyricPreview");
    assert_eq!(preview["text"], "[00:00.00]在线歌词");
    assert_eq!(preview["translation"], "[00:00.00]翻译");
    assert_eq!(preview["romaji"], "[00:00.00]音译");
    assert!(choose("lyricApply")["error"].is_null());
    send(&host, json!({"type":"offset","entryId":id,"offsetMs":-500}));
    let offset = wait_event(&rx, |e| e["offsetMs"] == -500);
    assert_eq!(offset["match"], "NCM · 候选");
    send(&host, json!({"type":"layout","layout":"apple"}));
    send(
        &host,
        json!({"type":"effects","effects":{"enabled":true,"bands":[4,3,-2,-3,-1,2,4,5,5,5],"preamp":-3,"pitch":2,"pitchSync":true,"normalization":true}}),
    );
    wait_event(&rx, |e| e["effects"]["enabled"] == true);
    send(&host, json!({"type":"sleep","minutes":15,"waitEnd":true}));
    wait_event(&rx, |e| e["sleep"]["waitEnd"] == true);
    send(&host, json!({"type":"sleep","minutes":0,"waitEnd":false}));
    wait_event(&rx, |e| e["type"] == "state" && e["sleep"].is_null());
    send(&host, json!({"type":"play"}));
    wait_event(&rx, |e| e["playing"] == true);
    send(&host, browse("stats", ""));
    assert_eq!(
        wait_event(&rx, |e| e["type"] == "page")["stats"]["plays"],
        1
    );
    drop(host);
    let (host, rx) = launch(dir.path());
    send(&host, json!({"type":"snapshot"}));
    let state = wait_event(&rx, |e| e["effects"]["enabled"] == true);
    assert_eq!(state["layout"], "apple");
    assert_eq!(state["effects"]["pitch"], 2);
    assert_eq!(state["offsetMs"], -500);
    assert_eq!(state["match"], "NCM · 候选");
    assert_eq!(state["playing"], false);
    send(&host, json!({"type":"quality","quality":"hq","entryId":id}));
    let restored = wait_event(&rx, |e| {
        e["requestedQuality"] == "hq" && e["loading"] == false
    });
    assert_eq!(restored["playing"], false);
    assert_eq!(restored["position"], state["position"]);
    assert_eq!(
        wait_event(&rx, |e| e["type"] == "lyric" && e["text"] != "")["text"],
        "[00:00.00]在线歌词"
    );
}

/// 开关约束自动取词和手动查询，关闭时恢复平台歌词，持久化仅包含手动选择
#[test]
#[ignore = "使用隔离音频输出和本机 HTTP 协议服务"]
fn pipewire_ttml_matching() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"configure","accounts":{"cookie":"MUSIC_U=fixture-only"}}),
    );
    wait_event(&rx, |e| e["type"] == "state");
    let playing = select_first(&host, &rx, "netease", "原曲");
    let id = &playing["current"]["entryId"];
    send(&host, json!({"type":"pause"}));
    wait_event(&rx, |e| e["playing"] == false);
    let search = || {
        send(
            &host,
            json!({"type":"lyricSearch","entryId":id,"source":"ttml","query":"示例","request":"search"}),
        );
        wait_event(&rx, |e| e["request"] == "search")
    };
    let online = |enabled: bool| {
        send(
            &host,
            json!({"type":"preference","key":"enableOnlineTTMLLyric","value":enabled}),
        );
        wait_event(&rx, |e| {
            e["preferences"]["enableOnlineTTMLLyric"] == enabled
        })
    };
    assert!(search()["error"].is_string());
    online(true);
    let auto = wait_event(&rx, |e| e["ttml"].is_string());
    assert_eq!(auto["text"], "[00:00.00]在线歌词");
    assert!(auto["ttml"].as_str().unwrap().contains("自动匹配"));
    assert_eq!(search()["items"][0]["title"], "手动候选");
    let choose = |action: &str| {
        send(
            &host,
            json!({"type":action,"entryId":id,"index":0,"request":"choice","search":"search"}),
        );
        wait_event(&rx, |e| e["request"] == "choice")
    };
    assert!(choose("lyricPreview")["text"]
        .as_str()
        .unwrap()
        .contains("手动匹配"));
    assert!(choose("lyricApply")["error"].is_null());
    send(&host, json!({"type":"snapshot"}));
    let snapshot = wait_event(&rx, |e| e["type"] == "state");
    assert_eq!(snapshot["match"], "TTML · 手动候选");
    let lyric = wait_event(&rx, |e| e["type"] == "lyric");
    assert!(lyric["text"].as_str().unwrap().contains("手动匹配"));
    assert!(online(false)["match"].is_null());
    let restored = wait_event(&rx, |e| e["type"] == "lyric");
    assert_eq!(restored["text"], "[00:00.00]在线歌词");
    assert!(restored["ttml"].is_null());
    drop(host);
    let db = Connection::open(dir.path().join("library.db")).unwrap();
    let pref: String = db
        .query_row(
            "SELECT value FROM ios_state WHERE key='lyricPreferences'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(pref.contains("手动候选"));
    assert!(!pref.contains("<tt"));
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
    let blocked = select_first(&host, &rx, "kugou", "试听");
    assert_eq!(blocked["playing"], false, "{blocked}");
    assert!(blocked["error"].as_str().unwrap().contains("试听"));
    send(
        &host,
        json!({"type":"preference","key":"allowTrialPlay","value":true}),
    );
    send(&host, json!({"type":"play"}));
    let trial = wait_event(&rx, |e| e["playing"] == true);
    assert_eq!(trial["trial"], true);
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
    assert_eq!(state["preferences"]["allowTrialPlay"], true);
    assert_eq!(state["trial"], false);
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
    // 插件成功返回了链接，但引擎打不开时仍需回到内置音源
    install(
        r#"lx.on('request', () => 'https://audio.music.126.net/missing');
        lx.send('inited',{sources:{wy:{actions:['musicUrl'],qualitys:['320k']}}})"#,
    );
    let state = select_first(&host, &rx, "netease", "正常");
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
#[test]
#[ignore = "由 pnpm test:ios 提供本地音源"]
fn download_queue_restores_and_respects_network() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"preference","key":"themeMode","value":"dark"}),
    );
    send(
        &host,
        json!({"type":"preference","key":"wifiOnly","value":true}),
    );
    send(&host, json!({"type":"network","cellular":true}));
    send(&host, browse("netease", "排队"));
    let page = wait_event(&rx, |e| e["type"] == "page");
    let add = json!({"type":"downloadRow","index":0,"view":"netease","revision":page["revision"]});
    send(&host, add.clone());
    let queued = wait_event(&rx, |e| e["tasks"][0]["status"] == "waiting");
    let id = &queued["tasks"][0]["id"];
    assert!(id.is_string() && queued["current"].is_null());
    send(&host, add);
    send(&host, json!({"type":"snapshot"}));
    let state = wait_event(&rx, |e| e["type"] == "state");
    assert_eq!(state["tasks"].as_array().unwrap().len(), 1);
    drop(host);

    let (host, rx) = launch(dir.path());
    send(&host, json!({"type":"snapshot"}));
    let state = receive(&rx);
    assert_eq!(state["preferences"]["themeMode"], "dark");
    assert_eq!(state["tasks"][0]["status"], "paused");
    send(&host, json!({"type":"transfer","action":"resume","id":id}));
    let progress = wait_event(&rx, |e| e["type"] == "transferProgress");
    assert_eq!(&progress["id"], id);
    assert!(progress["bytes"].as_u64().unwrap() > 0);
    wait_event(&rx, |e| e["tasks"] == json!([]));
    send(&host, json!({"type":"storage"}));
    let stats = wait_event(&rx, |e| e["storage"].is_object());
    assert_eq!(stats["storage"]["downloadBytes"], progress["total"]);
    assert_eq!(stats["storage"]["cacheBytes"], 0);
    send(&host, browse("downloads", ""));
    let page = wait_event(&rx, |e| e["type"] == "page");
    assert_eq!(page["tracks"][0]["title"], "排队");
    send(
        &host,
        json!({"type":"deleteRow","index":0,"view":"downloads","revision":page["revision"]}),
    );
    wait_event(&rx, |e| e["offlineRevision"] == 2);
    send(&host, json!({"type":"storage"}));
    assert_eq!(receive(&rx)["storage"]["downloadBytes"], 0);
}

#[test]
#[ignore = "使用本地音源验证取链失败、重试和账号切换"]
fn failed_download_keeps_its_identity() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    // 此曲的内置音源返回另一首的 ID，不允许写入离线文件
    send(&host, browse("netease", "插件"));
    let page = receive(&rx);
    send(
        &host,
        json!({"type":"downloadRow","index":0,"view":"netease","revision":page["revision"]}),
    );
    let failed = wait_event(&rx, |e| e["tasks"][0]["status"] == "failed");
    let id = &failed["tasks"][0]["id"];
    send(&host, json!({"type":"transfer","action":"resume","id":id}));
    let retry = wait_event(&rx, |e| e["tasks"][0]["status"] == "downloading");
    assert_eq!(&retry["tasks"][0]["id"], id);
    send(
        &host,
        json!({"type":"configure","accounts":{"scopes":{"netease":"new"}}}),
    );
    let changed = wait_event(&rx, |e| e["accountRevision"] == 1);
    assert_eq!(changed["tasks"], json!([]));
    send(&host, json!({"type":"transfer","action":"resume","id":id}));
    send(&host, json!({"type":"storage"}));
    let stats = wait_event(&rx, |e| e["storage"].is_object());
    assert_eq!(stats["storage"]["downloadBytes"], 0);
    assert_eq!(stats["tasks"], json!([]));
}

/// 上传经真实文件和原生 HTTP 边界，旧账号、非云盘行和其他搜索轮次均不能写入
#[test]
#[ignore = "由 pnpm test:ios 提供本地协议测试服务"]
fn cloud_upload_and_matching() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("track.wav");
    std::fs::rename(fixtures::tone_file(48000, "cloud"), &file).unwrap();
    let (host, rx) = launch(dir.path());
    let account = |cookie: &str, last: u64| {
        send(
            &host,
            json!({"type":"configure","accounts":{"cookie":cookie}}),
        );
        wait_event(&rx, |e| {
            e["type"] == "state"
                && e["accountRevision"].as_u64().unwrap() > last
                && e["signedIn"]["netease"] == true
        })
    };
    let page = |view: &str, query: &str| {
        send(&host, browse(view, query));
        wait_event(&rx, |e| e["type"] == "page")
    };
    let operation = |cmd: &Value| {
        send(&host, cmd.clone());
        wait_event(&rx, |e| e["type"] == "managed")
    };
    let state = account("MUSIC_U=fixture-only", 0);
    let local = page("local", "");
    let mut upload = json!({"type":"manage","action":"cloudUpload","view":"local","row":0,"request":"upload","revision":local["revision"],"accountRevision":state["accountRevision"]});
    let moved = file.with_extension("moved");
    std::fs::rename(&file, &moved).unwrap();
    assert!(operation(&upload)["error"].is_string());
    std::fs::rename(&moved, &file).unwrap();
    send(&host, upload.clone());
    send(&host, json!({"type":"cancelCloud","request":"upload"}));
    let cancelled = wait_event(&rx, |e| e["type"] == "managed");
    assert_eq!(cancelled["cancelled"], true, "{cancelled}");
    send(&host, upload.clone());
    let progress = wait_event(&rx, |e| {
        e["type"] == "transferProgress" || e["type"] == "managed"
    });
    assert_eq!(
        progress["bytes"],
        file.metadata().unwrap().len(),
        "{progress}"
    );
    let uploaded = wait_event(&rx, |e| e["type"] == "managed");
    assert_eq!(uploaded["options"]["instant"], false, "{uploaded}");
    assert!(!uploaded.to_string().contains("fixture-only"));
    let next = account(
        "MUSIC_U=instant",
        state["accountRevision"].as_u64().unwrap(),
    );
    upload["revision"] = page("local", "")["revision"].clone();
    assert!(operation(&upload)["error"].is_string());
    upload["accountRevision"] = next["accountRevision"].clone();
    let instant = operation(&upload);
    assert_eq!(instant["options"]["instant"], true, "{instant}");
    let cloud = page("personal", "cloud");
    let mut cmd = json!({"type":"manage","request":"find","view":"personal","revision":cloud["revision"],"accountRevision":next["accountRevision"],"action":"cloudSearch","row":0,"value":"目标"});
    let candidates = operation(&cmd);
    assert_eq!(
        candidates["options"]["candidates"][0]["id"], "42",
        "{candidates}"
    );
    cmd["request"] = json!("match");
    cmd["action"] = json!("cloudMatch");
    cmd["candidate"] = json!(0);
    cmd["search"] = json!("old");
    assert!(operation(&cmd)["error"].is_string());
    cmd["search"] = json!("find");
    assert!(operation(&cmd)["error"].is_null());
    assert!(operation(&cmd)["error"].is_string());
    cmd["action"] = json!("cloudReset");
    assert!(operation(&cmd)["error"].is_null());
    cmd["revision"] = page("personal", "liked")["revision"].clone();
    assert!(operation(&cmd)["error"].is_string());
}

/// FM 和评论引用当前播放身份，换账号时要恢复原队列及进度，不接受过期反馈
#[test]
#[ignore = "使用隔离音频输出和本机 HTTP 协议服务"]
fn pipewire_radio_and_comments() {
    let dir = tempfile::tempdir().unwrap();
    let (host, rx) = launch(dir.path());
    send(
        &host,
        json!({"type":"configure","accounts":{"cookie":"MUSIC_U=fixture-only"}}),
    );
    let account = wait_event(&rx, |e| e["type"] == "state");
    let revision = &account["accountRevision"];
    let original = select_first(&host, &rx, "netease", "原曲");
    send(&host, json!({"type":"pause"}));
    wait_event(&rx, |e| e["playing"] == false);
    send(&host, json!({"type":"seek","position":250}));
    let paused = wait_event(&rx, |e| {
        e["type"] == "state" && e["position"].as_f64().is_some_and(|n| n >= 240.0)
    });
    let fm = json!({"type":"recommend","kind":"fm","options":{"mode":"SCENE_RCMD","submode":"FOCUS"},"accountRevision":revision});
    send(&host, fm.clone());
    let radio = wait_event(&rx, |e| {
        e["playing"] == true && e["fm"]["submode"] == "FOCUS"
    });
    assert_eq!(radio["current"]["title"], "FM 第一首");
    assert_eq!(radio["queueRevision"], original["queueRevision"]);
    send(&host, json!({"type":"pause"}));
    wait_event(&rx, |e| e["playing"] == false);
    let id = &radio["current"]["entryId"];
    let comments = |tab: &str| {
        send(
            &host,
            json!({"type":"comments","entryId":id,"accountRevision":revision,"request":tab,"source":"netease","pageNumber":1,"tab":tab}),
        );
        wait_event(&rx, |e| e["type"] == "comments")
    };
    let hot = comments("hot");
    assert_eq!(hot["data"]["list"][0]["reply"][0]["text"], "回复", "{hot}");
    assert!(!hot.to_string().contains("https://"));
    assert_eq!(comments("new")["data"]["list"][0]["text"], "最新");
    send(
        &host,
        json!({"type":"fmExit","entryId":original["current"]["entryId"],"accountRevision":revision}),
    );
    send(
        &host,
        json!({"type":"fmDislike","entryId":id,"accountRevision":revision}),
    );
    wait_event(&rx, |e| e["current"]["title"] == "FM 第二首");
    send(&host, json!({"type":"configure","accounts":{}}));
    let restored = wait_event(&rx, |e| {
        e["signedIn"]["netease"] == false && e["fm"].is_null()
    });
    assert_eq!(restored["current"], original["current"]);
    assert_eq!(restored["position"], paused["position"]);
    assert_eq!(restored["playing"], false);
    send(&host, fm);
    send(&host, json!({"type":"snapshot"}));
    assert!(wait_event(&rx, |e| e["type"] == "state")["recommending"].is_null());
    send(
        &host,
        json!({"type":"configure","accounts":{"cookie":"MUSIC_U=fixture-only"}}),
    );
    let active = wait_event(&rx, |e| e["signedIn"]["netease"] == true);
    send(
        &host,
        json!({"type":"recommend","kind":"heart","accountRevision":active["accountRevision"]}),
    );
    let heart = wait_event(&rx, |e| {
        e["playing"] == true && e["current"]["title"] == "心动推荐"
    });
    assert_eq!(heart["heartMode"], true);
    assert_eq!(heart["mode"], "list");
    send(
        &host,
        json!({"type":"heartExit","accountRevision":active["accountRevision"],"entryId":heart["current"]["entryId"]}),
    );
    let normal = wait_event(&rx, |e| e["heartMode"] == false);
    assert_eq!(normal["queueRevision"], heart["queueRevision"]);
    assert_eq!(normal["current"], heart["current"]);
}

/// 用真实解码进度验证边界回跳、曲尾竞争、频谱和页面断开后的播放行为
#[test]
#[ignore = "由 scripts/test-pipewire.sh --ios 提供隔离的音频输出"]
fn pipewire_section_repeat_and_spectrum() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::rename(
        fixtures::tone_file(44100, "loop"),
        dir.path().join("loop.wav"),
    )
    .unwrap();
    let (host, rx) = launch(dir.path());
    let song = select_first(&host, &rx, "local", "");
    let entry = &song["current"]["entryId"];
    assert_eq!(song["audio"]["sourceSampleRate"], 44100, "{song}");
    assert_eq!(song["audio"]["sourceChannels"], 2);
    assert_eq!(song["audio"]["bitRate"], 1411200);
    assert_eq!(song["audio"]["outputSampleRate"], song["rate"]);
    assert_eq!(song["audio"]["codec"], "pcm_s16le");
    send(&host, json!({"type":"fft","enabled":true}));
    let frame = wait_event(&rx, |e| {
        e["type"] == "fftData"
            && e["data"]
                .as_str()
                .is_some_and(|s| STANDARD.decode(s).unwrap().iter().any(|v| *v > 0))
    });
    let bytes = STANDARD.decode(frame["data"].as_str().unwrap()).unwrap();
    assert_eq!(bytes.len(), 256);
    assert_eq!(bytes[..128], bytes[128..]);
    assert_eq!(frame["generation"], song["generation"]);
    send(&host, json!({"type":"pause"}));
    wait_event(&rx, |e| e["playing"] == false);
    let edit = |action: &str, value: i32| {
        send(
            &host,
            json!({"type":"abLoop","entryId":entry,"action":action,"value":value}),
        );
        wait_event(&rx, |e| e["type"] == "state")["abLoop"].clone()
    };
    edit("setA", 200);
    send(
        &host,
        json!({"type":"abLoop","entryId":"stale","action":"clearA"}),
    );
    assert_eq!(edit("setB", 200)["pointA"], 200);
    assert_eq!(edit("enable", 0)["enable"], false);
    edit("setB", 500);
    assert_eq!(edit("nudgeB", 100)["pointB"], 600);
    assert_eq!(edit("setB", 1100)["pointB"], 600);
    assert_eq!(edit("enable", 0)["enable"], true);
    assert_eq!(edit("clearA", 0)["enable"], false);
    edit("setA", 200);
    assert_eq!(edit("enable", 0)["enable"], true);
    send(&host, json!({"type":"detach"}));
    send(&host, json!({"type":"play"}));
    let start = wait_event(&rx, |e| e["playing"] == true);
    let repeat = |previous: &Value| {
        wait_event(&rx, |e| {
            assert_ne!(e["type"], "fftData");
            e["playing"] == true && e["generation"] != previous["generation"]
        })
    };
    let first = repeat(&start);
    assert_eq!(first["current"]["entryId"], *entry);
    assert!(
        (first["position"].as_f64().unwrap() - 200.0).abs() < 60.0,
        "{first}"
    );
    assert_eq!(edit("setB", 1000)["enable"], true);
    send(&host, json!({"type":"speed","speed":1.5}));
    let fast = wait_event(&rx, |e| e["audio"]["speed"] == 1.5);
    assert_eq!(fast["audio"]["isTempoActive"], true);
    let end = repeat(&fast);
    assert_eq!(end["current"]["entryId"], *entry);
    assert_eq!(end["abLoop"]["enable"], true);
    assert!(
        (end["position"].as_f64().unwrap() - 200.0).abs() < 60.0,
        "{end}"
    );
    send(&host, json!({"type":"next"}));
    let next = wait_event(&rx, |e| {
        e["playing"] == true && e["generation"] != end["generation"]
    });
    assert_eq!(
        next["abLoop"],
        json!({"pointA":null,"pointB":null,"enable":false})
    );
}
