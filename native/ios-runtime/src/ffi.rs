//! Swift 拥有唯一的宿主句柄，传入的字符串在返回前复制
use std::ffi::{c_char, CStr, CString};
use std::ptr;

use super::{Config, Message, RuntimeHost};

/// 验证并复制 C 字符串
unsafe fn text(input: *const c_char) -> Option<String> {
    if input.is_null() {
        return None;
    }
    unsafe { CStr::from_ptr(input) }
        .to_str()
        .ok()
        .map(String::from)
}

/// 启动可信业务包，成功初始化后异步通知 ready
/// # Safety
/// 传入字符串必须以零结尾，回调在释放宿主前始终有效且不得在回调内释放宿主
#[no_mangle]
pub unsafe extern "C" fn splayer_start(
    bundle: *const c_char,
    database: *const c_char,
    documents: *const c_char,
    cache: *const c_char,
    access: Option<super::files::Access>,
    notify: Option<extern "C" fn(*const c_char)>,
) -> *mut RuntimeHost {
    let (Some(script), Some(database), Some(documents), Some(notify)) = (
        unsafe { text(bundle) },
        unsafe { text(database) },
        unsafe { text(documents) },
        notify,
    ) else {
        return ptr::null_mut();
    };
    let Some(cache) = (unsafe { text(cache) }) else {
        return ptr::null_mut();
    };
    let config = Config {
        cache: cache.into(),
        access,
        script,
        database: database.into(),
        documents: documents.into(),
        notify: std::sync::Arc::new(move |value| {
            if let Ok(message) = CString::new(value) {
                notify(message.as_ptr());
            }
        }),
        #[cfg(test)]
        fixture: None,
    };
    RuntimeHost::start(config).map_or(ptr::null_mut(), |host| Box::into_raw(Box::new(host)))
}

/// 异步发送单条命令，不接受 JS 源码
/// # Safety
/// host 必须存活，json 指向以零结尾的 UTF-8 字符串
#[no_mangle]
pub unsafe extern "C" fn splayer_send(host: *const RuntimeHost, json: *const c_char) -> bool {
    let (Some(host), Some(json)) = (unsafe { host.as_ref() }, unsafe { text(json) }) else {
        return false;
    };
    if !serde_json::from_str::<serde_json::Value>(&json)
        .is_ok_and(|value| value["type"].is_string())
    {
        return false;
    }
    host.tx.send(Message::Command(json)).is_ok()
}

/// 等待核心线程退出，返回后不会再次触发回调
/// # Safety
/// 只允许宿主所有者释放一次，释放时不得并发发送命令
#[no_mangle]
pub unsafe extern "C" fn splayer_free(host: *mut RuntimeHost) {
    if !host.is_null() {
        drop(unsafe { Box::from_raw(host) });
    }
}
