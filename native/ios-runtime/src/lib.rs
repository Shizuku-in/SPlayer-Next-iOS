//! Swift 与测试共用的单线程 QuickJS 宿主
mod ffi;
mod services;

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Result};
use audio_engine::playback::{Playback, PlayerEvent};
use base64::{engine::general_purpose::STANDARD, Engine};
use rquickjs::{function::Func, CatchResultExt, Context, Ctx, Function, Object, Runtime};
use rusqlite::{types::ValueRef, Connection};
use serde_json::{json, Map, Value};
use services::Services;
use url::Url;

type Notify = Arc<dyn Fn(&str) + Send + Sync>;

struct Config {
    script: String,
    database: PathBuf,
    documents: PathBuf,
    notify: Notify,
    #[cfg(test)]
    fixture: Option<String>,
}

enum Message {
    Command(String),
    Audio(&'static str, u64, f64),
    Complete(u32, Result<Value>),
    Quit,
}

/// 只跨线程传递消息，生命周期由创建它的 Swift 对象管理
pub struct RuntimeHost {
    tx: mpsc::Sender<Message>,
    thread: Option<thread::JoinHandle<()>>,
}

impl RuntimeHost {
    /// 在独立栈上初始化 JS 和 SQLite，不阻塞主线程
    fn start(config: Config) -> Result<Self> {
        let (tx, rx) = mpsc::channel();
        let sender = tx.clone();
        let thread = thread::Builder::new()
            .name("ios-core".into())
            .stack_size(8 << 20)
            .spawn(move || {
                let notify = config.notify.clone();
                if let Err(_error) = run(config, sender, rx) {
                    #[cfg(test)]
                    eprintln!("{_error:#}");
                    notify(r#"{"type":"error","message":"核心运行失败"}"#);
                }
            })?;
        Ok(Self {
            tx,
            thread: Some(thread),
        })
    }
}

impl Drop for RuntimeHost {
    fn drop(&mut self) {
        let _ = self.tx.send(Message::Quit);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// 将宿主错误变成可被脚本捕获的异常
fn js_error(error: impl std::fmt::Display) -> rquickjs::Error {
    rquickjs::Error::new_into_js_message("host", "JS", error.to_string())
}

/// 迁移只读取 SQLite 原生标量，不能把普通文本当作 JSON 解析
fn query(db: &Connection, sql: &str) -> Result<String> {
    let mut statement = db.prepare(sql)?;
    let names: Vec<_> = statement.column_names().map(String::from).collect();
    let mut rows = statement.query([])?;
    let mut result = Vec::new();
    while let Some(row) = rows.next()? {
        let mut fields = Map::new();
        for (index, name) in names.iter().enumerate() {
            let value = match row.get_ref(index)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n) => n.into(),
                ValueRef::Real(n) => n.into(),
                ValueRef::Text(text) => std::str::from_utf8(text)?.into(),
                ValueRef::Blob(_) => anyhow::bail!("迁移不读取二进制列"),
            };
            fields.insert(name.clone(), value);
        }
        result.push(fields);
    }
    Ok(serde_json::to_string(&result)?)
}

/// 注册同步的短查询、系统随机源、URL 解析和单调时钟
fn utilities<'js>(ctx: &Ctx<'js>, db: Connection) -> rquickjs::Result<Object<'js>> {
    let host = Object::new(ctx.clone())?;
    let db = Rc::new(db);
    let store = db.clone();
    host.set(
        "save",
        Func::from(move |key: String, value: String| {
            store
                .execute(
                    "INSERT OR REPLACE INTO ios_state(key,value) VALUES(?1,?2)",
                    [key, value],
                )
                .map(|_| ())
                .map_err(js_error)
        }),
    )?;
    let read = db.clone();
    host.set(
        "sql",
        Func::from(move |sql: String| query(&read, &sql).map_err(js_error)),
    )?;
    host.set(
        "exec",
        Func::from(move |sql: String| db.execute_batch(&sql).map_err(js_error)),
    )?;
    host.set(
        "random",
        Func::from(|length: u16| {
            let mut bytes = vec![0; usize::from(length)];
            getrandom::fill(&mut bytes).map_err(js_error)?;
            Ok::<_, rquickjs::Error>(STANDARD.encode(bytes))
        }),
    )?;
    host.set("url", Func::from(|input: String, base: String| {
        let url = if base.is_empty() { Url::parse(&input) } else {
            Url::parse(&base).and_then(|url| url.join(&input))
        }.map_err(js_error)?;
        Ok::<_,rquickjs::Error>(json!({"href":url.as_str(),"search":url.query().map(|s|format!("?{s}")).unwrap_or_default(),"params":url.query_pairs().collect::<HashMap<_,_>>()}).to_string())
    }))?;
    let start = Instant::now();
    host.set(
        "now",
        Func::from(move || start.elapsed().as_secs_f64() * 1000.0),
    )?;
    Ok(host)
}

/// 事件回调只投递消息，避免在音频线程执行 JS
fn run(config: Config, tx: mpsc::Sender<Message>, rx: mpsc::Receiver<Message>) -> Result<()> {
    let io = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?;
    let player = Playback::new()?;
    let events = tx.clone();
    player.on_event(Arc::new(move |event, generation| {
        let (kind, ms) = match event {
            PlayerEvent::Ended => ("ended", 0.0),
            PlayerEvent::Position { position, .. } => ("position", position * 1000.0),
            PlayerEvent::OutputStalled | PlayerEvent::OutputFailed => ("failure", 0.0),
            PlayerEvent::SourceError { position, .. } => ("sourceError", position * 1000.0),
            _ => return,
        };
        let _ = events.send(Message::Audio(kind, generation, ms));
    }));
    let services = Services {
        player: player.clone(),
        documents: config.documents.canonicalize()?,
        server: Default::default(),
        client: reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .build()?,
        #[cfg(test)]
        fixture: config.fixture,
    };
    let db = Connection::open(config.database)?;
    db.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS ios_state(key TEXT PRIMARY KEY,value TEXT NOT NULL);")?;
    let runtime = Runtime::new()?;
    runtime.set_max_stack_size(2 << 20);
    runtime.set_memory_limit(64 << 20);
    let context = Context::full(&runtime)?;
    let result = context.with(|ctx| -> Result<()> {
        let jobs = Rc::new(RefCell::new(HashMap::new()));
        let pending = jobs.clone();
        let handle = io.handle().clone();
        let host = utilities(&ctx, db)?;
        host.set(
            "notify",
            Func::from(move |value: String| (config.notify)(&value)),
        )?;
        let audio = player.clone();
        host.set("pause", Func::from(move || audio.pause_immediately()))?;
        let audio = player.clone();
        host.set("stop", Func::from(move || audio.stop()))?;
        let audio = player.clone();
        host.set(
            "discard",
            Func::from(move |id: String| audio.cancel_prepared(&id)),
        )?;
        let config_server = services.clone();
        host.set(
            "server",
            Func::from(move |url: String| config_server.set_server(&url).map_err(js_error)),
        )?;
        host.set(
            "start",
            Func::from(move |id: u32, method: String, input: String| {
                let sender = tx.clone();
                let services = services.clone();
                let task = handle.spawn(async move {
                    let result = services.run(&method, &input).await;
                    let _ = sender.send(Message::Complete(id, result));
                });
                pending.borrow_mut().insert(id, task.abort_handle());
            }),
        )?;
        let cancel = jobs.clone();
        host.set(
            "cancel",
            Func::from(move |id: u32| {
                if let Some(task) = cancel.borrow_mut().remove(&id) {
                    task.abort();
                }
            }),
        )?;
        ctx.globals().set("__splayerHost", host)?;
        ctx.eval::<(), _>(config.script)
            .catch(&ctx)
            .map_err(|e| anyhow!("{e}"))?;
        let dispatch: Function = ctx.globals().get("dispatch")?;
        let complete: Function = ctx.globals().get("complete")?;
        let audio: Function = ctx.globals().get("audioEvent")?;
        loop {
            ctx.drain_jobs().map_err(|e| anyhow!("{e:?}"))?;
            let result = match rx.recv()? {
                Message::Quit => break,
                Message::Command(json) => dispatch.call::<_, ()>((json,)),
                Message::Audio(kind, generation, ms) => audio.call((kind, generation as f64, ms)),
                Message::Complete(id, result) => {
                    if jobs.borrow_mut().remove(&id).is_none() {
                        continue;
                    }
                    let (json, error) = match result {
                        Ok(value) => (value.to_string(), ""),
                        Err(_) => (String::new(), "原生任务失败"),
                    };
                    complete.call((id, json, error))
                }
            };
            result.catch(&ctx).map_err(|e| anyhow!("{e}"))?;
        }
        for (_, task) in jobs.borrow_mut().drain() {
            task.abort();
        }
        Ok(())
    });
    player.stop();
    result
}

#[cfg(test)]
mod tests;
