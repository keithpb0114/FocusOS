#[cfg(windows)]
mod os {
    use windows_sys::{
        core::w,
        Win32::{
            Foundation::{GetLastError, ERROR_NOT_FOUND},
            Security::Credentials::*,
        },
    };
    const TARGET: *const u16 = w!("FocusOS/DeepSeekApiKey");
    pub fn get() -> Result<Option<String>, String> {
        unsafe {
            let mut ptr = std::ptr::null_mut();
            if CredReadW(TARGET, CRED_TYPE_GENERIC, 0, &mut ptr) == 0 {
                return if GetLastError() == ERROR_NOT_FOUND {
                    Ok(None)
                } else {
                    Err("无法读取 Windows 凭据".into())
                };
            }
            let c = &*ptr;
            let bytes = if c.CredentialBlobSize == 0 {
                vec![]
            } else {
                std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec()
            };
            CredFree(ptr.cast());
            String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "凭据格式无效".into())
        }
    }
    pub fn set(mut key: String) -> Result<(), String> {
        let c = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: TARGET.cast_mut(),
            CredentialBlob: key.as_mut_ptr(),
            CredentialBlobSize: key.len() as u32,
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        if unsafe { CredWriteW(&c, 0) } == 0 {
            Err("无法写入 Windows 凭据".into())
        } else {
            Ok(())
        }
    }
    pub fn delete() -> Result<(), String> {
        unsafe {
            if CredDeleteW(TARGET, CRED_TYPE_GENERIC, 0) != 0 || GetLastError() == ERROR_NOT_FOUND {
                Ok(())
            } else {
                Err("无法删除 Windows 凭据".into())
            }
        }
    }
}
#[cfg(not(windows))]
mod os {
    pub fn get() -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn set(_: String) -> Result<(), String> {
        Err("仅支持 Windows 凭据管理器".into())
    }
    pub fn delete() -> Result<(), String> {
        Ok(())
    }
}
#[tauri::command]
pub fn cred_get_api_key() -> Result<Option<String>, String> {
    os::get()
}
#[tauri::command]
pub fn cred_set_api_key(key: String) -> Result<(), String> {
    os::set(key)
}
#[tauri::command]
pub fn cred_delete_api_key() -> Result<(), String> {
    os::delete()
}
