//! 每次取链创建独立运行时，插件不能访问核心对象、数据库或账号
use std::cell::Cell;
use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

use anyhow::{ensure, Context as _, Result};
use rquickjs::{function::Func, Context, Function, Promise, Runtime};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::watch;
use url::Url;

use super::{js_error, services::Services};

#[derive(Deserialize)]
struct Plugin {
    id: String,
    script: String,
    domains: Vec<String>,
}

#[derive(Deserialize)]
struct Request {
    method: String,
    url: Url,
    headers: HashMap<String, String>,
    body: String,
}

/// 仅连接用户指定的 HTTPS 域名，解析后固定公网地址并禁止重定向
async fn client(url: &Url, domains: &[String]) -> Result<reqwest::Client> {
    let name = url.domain().context("插件必须使用域名")?;
    ensure!(
        url.scheme() == "https"
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && domains.iter().any(|d| d == name),
        "未授权域名"
    );
    let addr = tokio::net::lookup_host((name, 443))
        .await?
        .find(|a| match a.ip().to_canonical() {
            IpAddr::V4(ip) => {
                !ip.is_private()
                    && !ip.is_loopback()
                    && !ip.is_link_local()
                    && !ip.is_multicast()
                    && !ip.is_broadcast()
                    && ip.octets()[0] != 0
                    && !(ip.octets()[0] == 100 && (64..128).contains(&ip.octets()[1]))
            }
            IpAddr::V6(ip) => ip.segments()[0] & 0xe000 == 0x2000,
        })
        .context("无可用的公网地址")?;
    Ok(reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .resolve(name, addr)
        .build()?)
}

/// 限制请求方法、标头和返回体，插件不继承任何内置音源的会话
async fn request(input: &str, domains: &[String]) -> Result<String> {
    ensure!(input.len() <= 128 * 1024);
    let r: Request = serde_json::from_str(input)?;
    let http = client(&r.url, domains).await?;
    let mut req = match r.method.as_str() {
        "GET" => http.get(r.url),
        "POST" => http.post(r.url).body(r.body),
        _ => anyhow::bail!("未授权方法"),
    };
    for (key, value) in r.headers {
        if !matches!(
            key.to_ascii_lowercase().as_str(),
            "host"
                | "connection"
                | "transfer-encoding"
                | "content-length"
                | "proxy-authorization"
                | "upgrade"
        ) {
            req = req.header(key, value);
        }
    }
    let mut response = req.send().await?;
    let mut body = vec![];
    while let Some(chunk) = response.chunk().await? {
        ensure!(body.len() + chunk.len() <= 512 * 1024);
        body.extend_from_slice(&chunk);
    }
    let headers: HashMap<_, _> = response
        .headers()
        .iter()
        .filter_map(|(k, v)| Some((k.as_str(), v.to_str().ok()?)))
        .collect();
    Ok(json!({"status":response.status().as_u16(),"headers":headers,"body":String::from_utf8_lossy(&body)}).to_string())
}

/// 超时、取消和内存超限仅终止本次插件任务
fn evaluate(
    plugin: Plugin,
    shim: &str,
    query: String,
    mut cancel: watch::Receiver<()>,
) -> Result<String> {
    let rt = Runtime::new()?;
    rt.set_memory_limit(16 << 20);
    rt.set_max_stack_size(512 << 10);
    let deadline = Instant::now() + Duration::from_secs(4);
    let interrupted = cancel.clone();
    rt.set_interrupt_handler(Some(Box::new(move || {
        Instant::now() >= deadline || interrupted.has_changed().is_err()
    })));
    let context = Context::full(&rt)?;
    let handle = tokio::runtime::Handle::current();
    let calls = Cell::new(0u8);
    context.with(|ctx| -> Result<String> {
        ctx.globals()
            .set("__splayerHost", super::primitives(&ctx)?)?;
        ctx.globals().set(
            "pluginRequest",
            Func::from(rquickjs::function::MutFn::from(move |input: String| {
                if calls.get() >= 6 || Instant::now() >= deadline {
                    return Err(js_error("请求超限"));
                }
                calls.set(calls.get() + 1);
                handle.block_on(async {
                    tokio::select! {
                        _=cancel.changed()=>Err(js_error("任务取消")),
                        _=tokio::time::sleep_until(deadline.into())=>Err(js_error("插件超时")),
                        value=request(&input,&plugin.domains)=>value.map_err(js_error),
                    }
                })
            })),
        )?;
        ctx.eval::<(), _>(shim.as_bytes())?;
        let resolve: Function = ctx.globals().get("resolvePlugin")?;
        ctx.eval::<(), _>(plugin.script)?;
        ctx.drain_jobs()
            .map_err(|_| anyhow::anyhow!("插件初始化失败"))?;
        let result: Promise = resolve.call((query,))?;
        let url: String = result.finish()?;
        ensure!(url.len() <= 8192 && Instant::now() < deadline);
        Ok(url)
    })
}

impl Services {
    /// 单槽位并发。超限时由核心回到内置音源
    pub async fn plugin(&self, data: Value) -> Result<Value> {
        let gate = self.plugin_gate.clone().try_acquire_owned()?;
        let file = self.downloads.with_file_name("plugin.json");
        ensure!(file.metadata()?.len() <= 2 << 20);
        let plugin: Plugin = serde_json::from_slice(&std::fs::read(file)?)?;
        ensure!(
            plugin.id == data["id"]
                && plugin.script.len() <= 512 * 1024
                && plugin.domains.len() <= 16
        );
        let domains = plugin.domains.clone();
        let (cancel, rx) = watch::channel(());
        let url = tokio::task::spawn_blocking(move || {
            let _permit = gate;
            evaluate(
                plugin,
                data["shim"].as_str().context("缺少兼容层")?,
                data["query"].to_string(),
                rx,
            )
        })
        .await??;
        drop(cancel);
        let parsed = Url::parse(&url)?;
        ensure!(
            self.allowed(&parsed, false)
                && domains.iter().any(|s| Some(s.as_str()) == parsed.domain()),
            "未授权的媒体域名"
        );
        Ok(Value::String(url))
    }
}
