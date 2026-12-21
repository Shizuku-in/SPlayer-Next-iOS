//! 目录授权的生命周期跟随实际扫描、解码和预载任务
use std::ffi::{c_char, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use anyhow::{ensure, Context, Result};
use serde_json::Value;

pub type Access = extern "C" fn(*const c_char, *mut c_char, usize) -> bool;

pub struct Scope {
    id: CString,
    access: Access,
}

impl Drop for Scope {
    fn drop(&mut self) {
        (self.access)(self.id.as_ptr(), std::ptr::null_mut(), 0);
    }
}

#[derive(Clone, Default)]
pub struct Folders {
    pub access: Option<Access>,
    current: Arc<Mutex<Option<Scope>>>,
    prepared: Arc<Mutex<Option<(String, Scope)>>>,
}

impl Folders {
    /// 原生授权回调只在宿主存活期间有效
    pub fn new(access: Option<Access>) -> Self {
        Self {
            access,
            ..Default::default()
        }
    }

    /// 目录标识必须来自原生选择器，网页无法直接提供路径
    pub fn open(&self, id: &str) -> Result<(PathBuf, Scope)> {
        let access = self.access.context("未授权目录")?;
        let id = CString::new(id)?;
        let mut path = [0; 4096];
        ensure!(
            access(id.as_ptr(), path.as_mut_ptr(), path.len()),
            "目录授权失效"
        );
        let scope = Scope { id, access };
        let root = Path::new(CStr::from_bytes_until_nul(&path.map(|b| b as u8))?.to_str()?)
            .canonicalize()?;
        ensure!(root.is_dir(), "目录不可用");
        Ok((root, scope))
    }

    /// 可用根目录只有沙盒及当前书签指向的目录
    pub fn resolve(
        &self,
        documents: &Path,
        data: &Value,
    ) -> Result<(PathBuf, PathBuf, Option<Scope>)> {
        let external = data["folder"]
            .as_str()
            .map(|id| self.open(id))
            .transpose()?;
        let (root, scope) = match external {
            Some((root, scope)) => (root, Some(scope)),
            None => (documents.to_owned(), None),
        };
        let name = Path::new(data["path"].as_str().context("缺少曲目路径")?);
        ensure!(name.is_relative(), "需要相对路径");
        let path = root.join(name).canonicalize()?;
        ensure!(path.starts_with(&root) && path.is_file(), "无效的曲目路径");
        Ok((path, root, scope))
    }

    /// 预载取消和提交都释放对应槽位的授权
    pub fn discard(&self, id: &str) {
        let mut slot = self.prepared.lock().unwrap();
        if slot.as_ref().is_some_and(|(key, _)| key == id) {
            *slot = None;
        }
    }

    /// 预载读取期间由工作线程同时持有授权
    pub fn prepare(&self, id: String, scope: Option<Scope>) {
        *self.prepared.lock().unwrap() = scope.map(|s| (id, s));
    }

    /// 新装载已接手解码后才释放上一轮目录
    pub fn replace(&self, scope: Option<Scope>) {
        *self.current.lock().unwrap() = scope;
    }
}
