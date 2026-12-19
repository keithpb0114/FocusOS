use regex::Regex;
use serde_json::Value;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

static PEM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?is)-----BEGIN [A-Z0-9 -]+-----.*?(?:-----END [A-Z0-9 -]+-----|$)").unwrap()
});

// The TS adapters check before IPC. Also reject credentials on direct IPC/import.
pub fn sensitive_text(text: &str) -> bool {
    let text = &text.nfkc().collect::<String>();
    if PEM.is_match(text) {
        return true;
    }
    if text.trim_start().starts_with(['{', '[', '"']) {
        if let Ok(decoded) = serde_json::from_str::<Value>(text) {
            return sensitive(&decoded);
        }
    }
    let lower = text.to_ascii_lowercase().replace("\\\"", "\"");
    let lower = lower.replace(char::is_whitespace, " ");
    let s = lower.as_str();
    s.match_indices("sk-").any(|(i, _)| {
        !s[..i].ends_with(|ch: char| ch.is_ascii_alphanumeric())
            && s[i + 3..]
                .starts_with(|ch: char| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
    }) || s.match_indices("bearer").any(|(i, _)| {
        let rest = &s[i + 6..];
        rest.starts_with(char::is_whitespace) && !rest.trim().is_empty()
    }) || [
        "密码", "口令", "密钥", "password", "passwd", "token", "secret", "api_key", "api-key",
        "api key", "apikey",
    ]
    .iter()
    .any(|label| {
        s.match_indices(label).any(|(i, _)| {
            let suffix = &s[i + label.len()..];
            if suffix.starts_with(' ') {
                let token = suffix
                    .trim_start()
                    .split(|c: char| !c.is_ascii_graphic())
                    .next()
                    .unwrap_or_default();
                if token.len() >= 6 && token.bytes().any(|b| b.is_ascii_digit()) {
                    return true;
                }
            }
            let rest = suffix.trim_start_matches(['"', '\'']).trim_start();
            let value = rest.strip_prefix([':', '：', '=', '＝', '是', '为']);
            value.is_some_and(|v| !v.trim().trim_matches(['"', '\'']).trim().is_empty())
        })
    })
}
pub fn sensitive(value: &Value) -> bool {
    match value {
        Value::String(s) => sensitive_text(s),
        Value::Array(items) => items.iter().any(sensitive),
        Value::Object(fields) => fields
            .iter()
            .any(|(key, v)| sensitive_text(&format!("{key}:value")) || sensitive(v)),
        _ => false,
    }
}

pub fn redact_local_paths(text: &str) -> String {
    static PATH: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?i)(?:((?:^|[^a-z]))[a-z]:[\\/]+|\\{2,}[^\\/\s]+[\\/]+|/(?:home|Users)/)[^\r\n"'<>|，。；]*"#,
        )
        .unwrap()
    });
    PATH.replace_all(text, "${1}[本机路径]").into_owned()
}

pub fn redact(text: &str) -> String {
    let normalized = text.nfkc().collect::<String>();
    let clean = if PEM.is_match(&normalized) {
        PEM.replace_all(&normalized, "[已隐去]")
    } else {
        std::borrow::Cow::Borrowed(text)
    };
    let lines = clean
        .lines()
        .map(|line| {
            if sensitive_text(line) {
                "[已隐去]"
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    if sensitive_text(&lines) {
        return "[已隐去]".into();
    }
    redact_local_paths(&lines)
}
