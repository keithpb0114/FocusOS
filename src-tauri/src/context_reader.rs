use crate::{
    db::{self, now_ms, Db},
    privacy::redact,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Cursor, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;
use zip::ZipArchive;

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    struct Dir(PathBuf);
    impl Dir {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(Uuid::new_v4().to_string());
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn zip(&self, name: &str, items: &[(&str, &str)]) -> PathBuf {
            let path = self.0.join(name);
            let mut z = zip::ZipWriter::new(File::create(&path).unwrap());
            for (n, body) in items {
                z.start_file(*n, zip::write::SimpleFileOptions::default())
                    .unwrap();
                z.write_all(body.as_bytes()).unwrap();
            }
            z.finish().unwrap();
            path
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn private_blocks_and_local_paths() {
        let text="标题\n-----BEGIN RSA PRIVATE KEY-----\nprivate_chunk\n-----END RSA PRIVATE KEY-----\npassword=hidden\n结束";
        assert_eq!(redact(text), "标题\n[已隐去]\n[已隐去]\n结束");
        assert!(
            !redact("-----BEGIN OPENSSH PRIVATE KEY-----\nprivate_chunk").contains("private_chunk")
        );
        for path in [
            r"C:\Users\alice\my file",
            r"\\host\share\file",
            "/Users/test/file",
            "/home/abc",
        ] {
            assert_eq!(redact(path), "[本机路径]");
        }
    }
    #[test]
    fn offset_cannot_turn_redactions_into_evidence() {
        for body in [redact("password=hidden"), redact("/home/abc")] {
            assert_eq!(excerpt(&body, 1, 3500), "");
            assert_eq!(excerpt(&body, 0, 3), "");
            assert_eq!(excerpt(&format!("{body}正文"), 1, 3500), "正文");
            assert_eq!(excerpt(&body, 0, 3500), body);
        }
    }
    #[test]
    fn listing_reports_entry_and_depth_limits() {
        let dir = Dir::new();
        for i in 0..121 {
            fs::write(dir.0.join(format!("{i}.txt")), "ok").unwrap();
        }
        let page = folder(&dir.0).unwrap().page("", 4);
        assert_eq!(page["entries"].as_array().unwrap().len(), 120);
        assert_eq!(page["truncated"], true);
        let paths = Listing {
            entries: vec!["src/main.rs".into()],
            truncated: false,
        };
        assert_eq!(paths.page("", 1)["truncated"], true);
    }
    #[test]
    fn bounded_code_folder_zip_and_office() {
        let dir = Dir::new();
        let main = dir.0.join("main.rs");
        fs::write(&main, format!("password=hidden\n{}tail", "x".repeat(65536))).unwrap();
        let s = Source::parse(&main).unwrap();
        assert_eq!(s.meta["truncated"], true);
        assert!(!s.body.contains("hidden") && !s.body.contains("tail"));
        fs::write(dir.0.join(".env.local"), "secret").unwrap();
        fs::create_dir_all(dir.0.join("a/b/c/d")).unwrap();
        fs::write(dir.0.join("a/b/c/d/too_deep"), "no").unwrap();
        fs::create_dir_all(dir.0.join("node_modules")).unwrap();
        fs::write(dir.0.join("node_modules/x"), "no").unwrap();
        let listing = folder(&dir.0).unwrap();
        assert!(listing.truncated);
        assert_eq!(listing.entries, vec!["main.rs"]);
        let zip = dir.zip(
            "code.zip",
            &[
                ("src/a.ts", "正文\napi_key=hidden"),
                ("../outside", "bad"),
                ("token.txt", "bad"),
                ("nested.zip", "bad"),
                ("bomb.txt", &"A".repeat(120000)),
            ],
        );
        let entries = zip_names(&zip).unwrap().entries;
        assert_eq!(entries.len(), 2);
        let mut used = 0;
        let (body, _) = zip_text(&zip, "src/a.ts", &mut used).unwrap();
        assert!(!body.contains("hidden"));
        assert!(zip_text(&zip, "../outside", &mut used).is_err());
        assert!(zip_text(&zip, "bomb.txt", &mut used).is_err());
        let doc = dir.zip(
            "报告.docx",
            &[("word/document.xml", "<w:p><w:t>计划 &amp; 时间</w:t></w:p>")],
        );
        assert!(office(&doc).unwrap().contains("计划 & 时间"));
        let bomb = dir.zip("bad.xlsx", &[("xl/sharedStrings.xml", &"a".repeat(200000))]);
        assert!(office(&bomb).is_err());
    }
    #[test]
    fn compressed_images_have_bounded_dimensions() {
        let img = image::RgbImage::new(2048, 100);
        let mut bytes = Cursor::new(Vec::new());
        img.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        let output = jpeg(bytes.get_ref()).unwrap();
        assert!(output.len() <= 1536 * 1024);
        assert_eq!(image::load_from_memory(&output).unwrap().width(), 1536);
        assert!(jpeg(b"bad").is_err());
    }
    fn make_pdf(path: &Path, body: &str) {
        use lopdf::{dictionary, Document, Stream};
        let mut d = Document::with_version("1.4");
        d.reference_table.cross_reference_type = lopdf::xref::XrefType::CrossReferenceTable;
        let pages = d.new_object_id();
        let stream = d.add_object(Stream::new(dictionary! {}, body.as_bytes().to_vec()));
        let page = d.add_object(dictionary! {"Type"=>"Page","Parent"=>pages,"Contents"=>stream});
        d.objects.insert(
            pages,
            dictionary! {"Type"=>"Pages","Kids"=>vec![page.into()],"Count"=>1}.into(),
        );
        let catalog = d.add_object(dictionary! {"Type"=>"Catalog","Pages"=>pages});
        d.trailer.set("Root", catalog);
        d.compress();
        d.save(path).unwrap();
    }
    #[test]
    fn pdf_stream_and_scan_fallback() {
        let dir = Dir::new();
        let path = dir.0.join("source.pdf");
        make_pdf(&path, "BT (hello) Tj ET");
        let s = Source::parse(&path).unwrap();
        assert!(s.body.contains("hello"));
        make_pdf(&path, "q Q");
        assert!(Source::parse(&path).unwrap().meta["parse_warning"].is_string());
        make_pdf(&path, &format!("BT ({}) Tj ET", "a".repeat(512 * 1024)));
        assert!(Source::parse(&path).unwrap().meta["parse_warning"].is_string());
    }
}

type Out<T> = Result<T, String>;
const K: u64 = 1024;
const M: u64 = 1024 * K;
const WARNING: &str = "资料较大或格式无法安全读取，请改为粘贴重点内容";
const MISSING: &str = "资料已失效，请重新关联";
fn safe<T, E>(r: Result<T, E>) -> Out<T> {
    r.map_err(|_| WARNING.into())
}
fn check(ok: bool) -> Out<()> {
    if ok {
        Ok(())
    } else {
        Err(WARNING.into())
    }
}
pub async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Out<T> + Send + 'static) -> Out<T> {
    safe(tauri::async_runtime::spawn_blocking(f).await)?
}

fn clipped(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
fn allowed(part: &str) -> bool {
    let name = part.to_lowercase();
    !part.is_empty()
        && !part.contains(['\\', '/', ':', '\0'])
        && !part.ends_with([' ', '.'])
        && !matches!(
            name.as_str(),
            ".git"
                | ".svn"
                | ".hg"
                | "node_modules"
                | "target"
                | "dist"
                | "build"
                | ".venv"
                | "venv"
                | ".ssh"
                | ".aws"
                | ".idea"
                | ".next"
                | "__pycache__"
                | ".npmrc"
                | ".netrc"
                | "id_rsa"
                | "id_ed25519"
        )
        && !name.starts_with(".env")
        && !["secret", "credential", "token"]
            .iter()
            .any(|k| name.contains(k))
        && ![".pem", ".key", ".pfx", ".p12"]
            .iter()
            .any(|k| name.ends_with(k))
        && redact(part) == part
}
fn ext(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase()
}
fn virtual_file(path: &str) -> bool {
    path.split('/').count() <= 4
        && path.split('/').all(allowed)
        && !matches!(
            ext(Path::new(path)).as_str(),
            "zip" | "rar" | "7z" | "tar" | "gz" | "docx" | "xlsx" | "pptx" | "odt"
        )
}
fn regular(path: &Path) -> bool {
    let Ok(m) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !m.is_symlink() && (m.is_file() || m.is_dir())
}
#[derive(Default)]
struct Listing {
    entries: Vec<String>,
    truncated: bool,
}
impl Listing {
    fn page(self, subpath: &str, max_depth: usize) -> Value {
        let prefix = format!("{subpath}/");
        let mut truncated = self.truncated;
        let mut entries = Vec::new();
        for path in self.entries {
            if !subpath.is_empty() && !path.starts_with(&prefix) {
                continue;
            }
            if entries.len() >= 120 || path.split('/').count() > max_depth.min(4) {
                truncated = true;
            } else {
                entries.push(path);
            }
        }
        json!({"entries": entries, "truncated": truncated})
    }
}
fn folder(root: &Path) -> Out<Listing> {
    fn walk(root: &Path, dir: &Path, depth: u8, left: &mut usize, out: &mut Listing) -> Out<()> {
        let listing = safe(fs::read_dir(dir))?;
        for item in listing {
            if *left == 0 {
                out.truncated = true;
                break;
            }
            *left -= 1;
            let Ok(item) = item else { continue };
            let p = item.path();
            if !allowed(&item.file_name().to_string_lossy()) || !regular(&p) {
                continue;
            }
            let Ok(real) = p.canonicalize() else { continue };
            let Ok(relative) = real.strip_prefix(root) else {
                continue;
            };
            if real.is_dir() {
                if depth < 4 {
                    let _ = walk(root, &real, depth + 1, left, out);
                } else {
                    out.truncated = true;
                }
            } else {
                let subpath = relative.to_string_lossy().replace('\\', "/");
                if virtual_file(&subpath) {
                    out.entries.push(subpath)
                }
            }
        }
        Ok(())
    }
    check(regular(root))?;
    let root = safe(root.canonicalize())?;
    let mut out = Listing::default();
    walk(&root, &root, 1, &mut 400, &mut out)?;
    Ok(out)
}
fn bounded(reader: impl Read, n: u64) -> Out<Vec<u8>> {
    let mut data = vec![];
    safe(reader.take(n + 1).read_to_end(&mut data))?;
    check(data.len() as u64 <= n)?;
    Ok(data)
}
fn open(path: &Path, n: u64) -> Out<File> {
    check(regular(path))?;
    let file = File::open(path).map_err(|_| MISSING.to_string())?;
    check(safe(file.metadata())?.len() <= n)?;
    Ok(file)
}
fn utf8(bytes: &[u8]) -> Out<&str> {
    check(!bytes.contains(&0))?;
    match std::str::from_utf8(bytes) {
        Ok(s) => Ok(s),
        Err(e) if e.error_len().is_none() && bytes.len() == 65536 => {
            safe(std::str::from_utf8(&bytes[..e.valid_up_to()]))
        }
        _ => Err(WARNING.into()),
    }
}
fn code(path: &Path) -> Out<(String, bool)> {
    let file = open(path, u64::MAX)?;
    let truncated = safe(file.metadata())?.len() > 64 * K;
    let mut bytes = vec![];
    safe(file.take(64 * K).read_to_end(&mut bytes))?;
    Ok((utf8(&bytes)?.to_owned(), truncated))
}
fn archive(path: &Path, office: bool) -> Out<ZipArchive<File>> {
    let z = safe(ZipArchive::new(open(
        path,
        if office { 10 * M } else { 15 * M },
    )?))?;
    check(z.len() <= 500)?;
    Ok(z)
}
fn zip_names(path: &Path) -> Out<Listing> {
    let z = archive(path, false)?;
    let mut listing = Listing {
        entries: vec![],
        truncated: z.len() > 400,
    };
    for name in (0..z.len().min(400)).filter_map(|i| z.name_for_index(i)) {
        if name.split('/').count() > 4 {
            listing.truncated = true;
        } else if virtual_file(name) {
            listing.entries.push(name.to_owned());
        }
    }
    Ok(listing)
}
fn zip_text(path: &Path, name: &str, used: &mut u64) -> Out<(String, bool)> {
    let mut z = archive(path, false)?;
    check(virtual_file(name) && (0..z.len().min(400)).any(|i| z.name_for_index(i) == Some(name)))?;
    let file = safe(z.by_name(name))?;
    let cap = file.compressed_size().saturating_mul(30);
    check(file.size() <= cap && *used < 256 * K)?;
    let mut buf = vec![];
    let remaining = 256 * K - *used;
    let read = file
        .take((64 * K + 1).min(remaining).min(cap.saturating_add(1)))
        .read_to_end(&mut buf);
    *used += buf.len() as u64;
    safe(read)?;
    check(buf.len() as u64 <= cap)?;
    let truncated = buf.len() > 65536 || buf.len() as u64 == remaining;
    buf.truncate(65536);
    Ok((redact(utf8(&buf)?), truncated))
}

fn office(path: &Path) -> Out<String> {
    use quick_xml::events::Event;
    let mut z = archive(path, true)?;
    let mut left = 8 * M;
    let mut out = String::new();
    for i in 0..z.len() {
        let name = z.name_for_index(i).unwrap_or("");
        if !name.ends_with(".xml")
            || !name.split('/').all(allowed)
            || !(matches!(
                name,
                "word/document.xml" | "content.xml" | "xl/sharedStrings.xml"
            ) || [
                "word/header",
                "word/footer",
                "ppt/slides/slide",
                "xl/worksheets/sheet",
            ]
            .iter()
            .any(|p| name.starts_with(p)))
        {
            continue;
        }
        let f = safe(z.by_index(i))?;
        let limit = (2 * M)
            .min(left)
            .min(f.compressed_size().saturating_mul(30));
        check(f.size() <= limit)?;
        let data = bounded(f, limit)?;
        left -= data.len() as u64;
        let mut reader = quick_xml::Reader::from_reader(data.as_slice());
        loop {
            match safe(reader.read_event())? {
                Event::Eof => break,
                Event::DocType(_) => return Err(WARNING.into()),
                Event::Text(t) => out.push_str(&safe(t.decode())?),
                Event::CData(t) => out.push_str(&safe(t.decode())?),
                Event::GeneralRef(t) => {
                    let escaped = format!("&{};", safe(t.decode())?);
                    out.push_str(&safe(quick_xml::escape::unescape(&escaped))?);
                }
                Event::End(t)
                    if matches!(t.local_name().as_ref(), b"p" | b"h" | b"row" | b"si" | b"c") =>
                {
                    out.push('\n')
                }
                _ => {}
            }
        }
        out.push('\n');
    }
    check(!out.trim().is_empty())?;
    Ok(out)
}

fn jpeg(bytes: &[u8]) -> Out<Vec<u8>> {
    use image::{codecs::jpeg::JpegEncoder, ImageReader};
    check(bytes.len() <= 20 * M as usize)?;
    let reader = safe(ImageReader::new(Cursor::new(bytes)).with_guessed_format())?;
    let (w, h) = safe(reader.into_dimensions())?;
    check(w > 0 && h > 0 && u64::from(w) * u64::from(h) <= 25_000_000)?;
    let mut img = safe(image::load_from_memory(bytes))?;
    for edge in [1536, 1024, 768, 384] {
        if img.width().max(img.height()) > edge {
            img = img.thumbnail(edge, edge)
        }
        let mut data = vec![];
        safe(JpegEncoder::new_with_quality(&mut data, 82).encode_image(&img.to_rgb8()))?;
        if data.len() <= 1536 * K as usize {
            return Ok(data);
        }
    }
    Err(WARNING.into())
}

fn pdf(path: &Path) -> Out<(String, bool)> {
    use lopdf::{Document, Object, ObjectId, Reader};
    fn filter(id: ObjectId, obj: &mut Object) -> Option<(ObjectId, Object)> {
        if let Ok(stream) = obj.as_stream() {
            let d = &stream.dict;
            if d.has_type(b"ObjStm")
                || d.has_type(b"EmbeddedFile")
                || d.has_type(b"XRef")
                || d.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| {
                    matches!(n, b"Image" | b"Type1C" | b"CIDFontType0C" | b"OpenType")
                })
                || d.has(b"Length1")
            {
                return None;
            }
        }
        // lopdf uses only the Option for ordinary objects, not the returned clone.
        Some((id, Object::Null))
    }
    let data = bounded(open(path, 10 * M)?, 10 * M)?;
    // Xref streams and encrypted object streams are expanded before lopdf's callback.
    // Only accept a single classic xref, with bounded, distinct object offsets.
    check(data.starts_with(b"%PDF-"))?;
    let start = data
        .windows(9)
        .rposition(|s| s == b"startxref")
        .ok_or(WARNING)?;
    let off: usize = safe(
        safe(std::str::from_utf8(&data[start + 9..]))?
            .split_whitespace()
            .next()
            .ok_or(WARNING)?
            .parse(),
    )?;
    let xref = data.get(off..start).ok_or(WARNING)?;
    check(
        xref.starts_with(b"xref")
            && !xref.contains(&b'#')
            && ![b"/Prev".as_slice(), b"/Encrypt", b"/XRefStm"]
                .iter()
                .any(|k| xref.windows(k.len()).any(|v| v == *k)),
    )?;
    let mut offsets = std::collections::HashSet::new();
    let mut rows = 0;
    for line in String::from_utf8_lossy(xref).lines().skip(1) {
        if line.trim().starts_with("trailer") {
            break;
        }
        let mut parts = line.split_whitespace();
        let Some(first) = parts.next() else { continue };
        let second = parts.next().ok_or(WARNING)?;
        match parts.next() {
            Some("n") => {
                let i: usize = safe(first.parse())?;
                check(i < off && offsets.insert(i))?
            }
            Some("f") => {}
            None => {
                let n: usize = safe(second.parse())?;
                check(n <= 15001)?;
                rows += n;
                check(rows <= 15001)?
            }
            _ => return Err(WARNING.into()),
        }
    }
    check(offsets.len() <= 15000 && rows > 0)?;
    // A stream must lie wholly inside its own object. Reject indirect lengths
    // instead of allowing aliases to make lopdf copy overlapping file ranges.
    let mut ordered: Vec<_> = offsets.into_iter().collect();
    ordered.sort_unstable();
    ordered.push(off);
    let length = safe(regex::bytes::Regex::new(r"/Length\s+(\d+)\s*([/>])"))?;
    for pair in ordered.windows(2) {
        let object = &data[pair[0]..pair[1]];
        if let Some(pos) = object.windows(6).position(|w| w == b"stream") {
            let dict = &object[..pos];
            check(
                !dict.contains(&b'#')
                    && dict
                        .windows(8)
                        .filter(|w| w.starts_with(b"/Length") && w[7].is_ascii_whitespace())
                        .count()
                        == 1,
            )?;
            let field = length.captures(dict).ok_or(WARNING)?;
            let size: usize = safe(safe(std::str::from_utf8(&field[1]))?.parse())?;
            check(size <= object.len() - pos - 6)?;
        }
    }
    let reader = Reader {
        buffer: &data,
        document: Document::new(),
        encryption_state: None,
        raw_objects: Default::default(),
    };
    let mut doc = safe(reader.read(Some(filter)))?;
    check(doc.objects.len() <= 15000 && !doc.is_encrypted())?;
    let fonts: Vec<_> = doc
        .objects
        .values()
        .filter_map(|o| o.as_dict().ok())
        .flat_map(|d| d.iter())
        .filter(|(k, _)| k.starts_with(b"FontFile"))
        .filter_map(|(_, o)| o.as_reference().ok())
        .collect();
    for id in fonts {
        doc.objects.remove(&id);
    }
    let pages: Vec<_> = doc.page_iter().take(41).collect();
    let mut left = 4 * M;
    let mut out = String::new();
    for page in pages.iter().take(40) {
        for id in doc.get_page_contents(*page) {
            let s = safe(safe(doc.get_object(id))?.as_stream())?;
            let limit = left.min(512 * K);
            let bytes = if s.dict.has(b"Filter") {
                check(
                    safe(s.filters())? == [b"FlateDecode".as_slice()]
                        && !s.dict.has(b"DecodeParms"),
                )?;
                bounded(flate2::read::ZlibDecoder::new(s.content.as_slice()), limit)?
            } else {
                check(s.content.len() as u64 <= limit)?;
                s.content.clone()
            };
            left -= bytes.len() as u64;
            // Never use get_page_content/extract_text: they decompress referenced streams without a budget.
            check(
                !bytes
                    .windows(3)
                    .any(|w| w.starts_with(b"BI") && (w[2].is_ascii_whitespace() || w[2] == b'/')),
            )?;
            let content = safe(lopdf::content::Content::decode(&bytes))?;
            for op in content.operations {
                match op.operator.as_str() {
                    "Tj" | "TJ" | "'" | "\"" => {
                        for value in op.operands {
                            for item in value
                                .as_array()
                                .map(Vec::as_slice)
                                .unwrap_or(std::slice::from_ref(&value))
                            {
                                if let Ok(s) = item.as_str() {
                                    if s.starts_with(&[254, 255]) {
                                        let u: Vec<u16> = s[2..]
                                            .chunks_exact(2)
                                            .map(|p| u16::from_be_bytes([p[0], p[1]]))
                                            .collect();
                                        out.push_str(&String::from_utf16_lossy(&u));
                                    } else {
                                        out.push_str(utf8(s)?)
                                    }
                                }
                            }
                        }
                    }
                    "ET" | "T*" | "Td" => out.push('\n'),
                    _ => {}
                }
            }
        }
        out.push('\n');
    }
    check(!out.trim().is_empty())?;
    Ok((out, pages.len() > 40))
}

#[derive(Default)]
pub struct ContextRegistry {
    target: Mutex<Value>,
    sources: Mutex<HashMap<String, Arc<Source>>>,
    budgets: Mutex<HashMap<String, Arc<Mutex<ZipBudget>>>>,
}
#[derive(Default)]
struct ZipBudget {
    used: u64,
    cache: HashMap<String, (String, bool)>,
}
#[derive(Default)]
pub(crate) struct Source {
    meta: Value,
    path: Option<PathBuf>,
    body: String,
    image: Vec<u8>,
}
impl Source {
    fn new(name: &str, kind: &str) -> Self {
        Self {
            meta: json!({"id":Uuid::new_v4().to_string(),"name":clipped(&redact(name),60),"kind":kind,"persisted":false,"created_at":now_ms(),"summary":""}),
            ..Default::default()
        }
    }
    fn set_text(&mut self, text: &str, truncated: bool, limit: usize) {
        let clean = redact(text);
        self.meta["redacted"] = json!(clean != text);
        self.meta["truncated"] = json!(truncated || clean.chars().count() > limit);
        self.body = excerpt(&clean, 0, limit);
        self.meta["summary"] = json!(clipped(&self.body, 120));
        self.meta["preview_text"] = json!(clipped(&self.body, 2000));
    }
    fn image(name: &str, bytes: &[u8]) -> Out<Self> {
        let mut s = Self::new(name, "image");
        s.image = jpeg(bytes)?;
        s.meta["image_data_url"] = json!(format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode(&s.image)
        ));
        s.meta["mime"] = json!("image/jpeg");
        s.meta["summary"] = json!("图片");
        s.meta["byte_size"] = json!(s.image.len());
        Ok(s)
    }
    fn parse(path: &Path) -> Out<Self> {
        let name = path.file_name().and_then(|s| s.to_str()).ok_or(WARNING)?;
        check(allowed(name) && regular(path))?;
        let path = safe(path.canonicalize())?;
        let mut s = Self::new(name, "file");
        if path.is_dir() {
            s.meta["kind"] = json!("folder");
        } else {
            s.meta["byte_size"] = json!(safe(path.metadata())?.len());
            match ext(&path).as_str() {
                "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => {
                    return Self::image(name, &bounded(open(&path, 20 * M)?, 20 * M)?)
                }
                "zip" => s.meta["kind"] = json!("archive"),
                "docx" | "xlsx" | "pptx" | "odt" => s.set_text(&office(&path)?, false, 60000),
                "pdf" => match pdf(&path) {
                    Ok((body, truncated)) => s.set_text(&body, truncated, 60000),
                    Err(_) => {
                        s.meta["parse_warning"] =
                            json!("未能安全提取 PDF 正文，请截图或粘贴关键页");
                        s.meta["summary"] = s.meta["parse_warning"].clone()
                    }
                },
                _ => {
                    let (text, truncated) = code(&path)?;
                    s.set_text(&text, truncated, 65536)
                }
            }
        }
        s.path = Some(path);
        if matches!(s.meta["kind"].as_str(), Some("archive" | "folder")) {
            let n = s.entries()?.entries.len();
            s.meta["entry_count"] = json!(n);
            s.meta["summary"] = json!(format!("{n} 项资料"));
        }
        Ok(s)
    }
    fn entries(&self) -> Out<Listing> {
        if let Some(path) = &self.path {
            check(regular(path) && safe(path.canonicalize())? == *path)?;
        }
        match self.meta["kind"].as_str() {
            Some("archive") => zip_names(self.path.as_ref().ok_or(MISSING)?),
            Some("folder") => folder(self.path.as_ref().ok_or(MISSING)?),
            _ => Ok(Listing::default()),
        }
    }
    fn read(&self, app: &AppHandle, id: &str, sub: &str) -> Out<(String, bool)> {
        if sub.is_empty() {
            return Ok((self.body.clone(), self.meta["truncated"] == true));
        }
        check(virtual_file(sub))?;
        let root = self.path.as_ref().ok_or(MISSING)?;
        if self.meta["kind"] == "archive" {
            let registry = app.state::<ContextRegistry>();
            let budget = safe(registry.budgets.lock())?
                .entry(id.to_owned())
                .or_default()
                .clone();
            let mut z = safe(budget.lock())?;
            if let Some(row) = z.cache.get(sub) {
                return Ok(row.clone());
            }
            let row = zip_text(root, sub, &mut z.used)?;
            z.cache.insert(sub.to_owned(), row.clone());
            return Ok(row);
        }
        check(self.meta["kind"] == "folder")?;
        let mut p = root.clone();
        for part in sub.split('/') {
            p.push(part);
            check(regular(&p) && safe(p.canonicalize())?.starts_with(root))?;
        }
        let (text, truncated) = code(&p)?;
        Ok((redact(&text), truncated))
    }
}

fn resolve(app: &AppHandle, id: &str) -> Out<Arc<Source>> {
    let db = app.state::<Db>();
    let row = {
        let c = safe(db.0.lock())?;
        safe(db::material(&c, id))?
    };
    if let Some(meta) = row {
        return Ok(Arc::new(match meta["kind"].as_str() {
            Some("note") => Source {
                body: redact(meta["note_text"].as_str().unwrap_or_default()),
                meta,
                ..Default::default()
            },
            Some("image") => {
                let rel = meta["managed_rel_path"].as_str().ok_or(MISSING)?;
                check(rel == managed(id)?)?;
                let path = safe(app.path().app_data_dir())?.join(rel);
                let bytes = bounded(open(&path, 1536 * K)?, 1536 * K)?;
                let mut s = Source::new("图片", "image");
                s.meta["image_data_url"] =
                    json!(format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)));
                s
            }
            _ => {
                let path = Path::new(meta["source_path"].as_str().ok_or(MISSING)?);
                if !path.exists() {
                    return Err(MISSING.into());
                }
                check(regular(path) && safe(path.canonicalize())? == path)?;
                if matches!(meta["kind"].as_str(), Some("folder" | "archive")) {
                    return Ok(Arc::new(Source {
                        path: Some(path.to_owned()),
                        meta,
                        ..Default::default()
                    }));
                }
                let s = Source::parse(path)?;
                check(s.meta["kind"] == meta["kind"])?;
                s
            }
        }));
    }
    safe(app.state::<ContextRegistry>().sources.lock())?
        .get(id)
        .cloned()
        .ok_or(MISSING.into())
}

fn managed(id: &str) -> Out<String> {
    check(Uuid::parse_str(id).is_ok())?;
    Ok(format!("materials/{id}.jpg"))
}

fn forget(app: &AppHandle, id: &str) {
    let registry = app.state::<ContextRegistry>();
    if let Ok(mut map) = registry.sources.lock() {
        map.remove(id);
    }
    if let Ok(mut map) = registry.budgets.lock() {
        map.remove(id);
    };
}
pub(crate) fn save(app: &AppHandle, edit: Value, relink: Option<Source>) -> Out<()> {
    let id = edit["id"].as_str().ok_or(MISSING)?;
    let db = app.state::<Db>();
    let old = {
        let c = safe(db.0.lock())?;
        safe(db::material(&c, id))?
    };
    let replacing = relink.is_some();
    let source = if let Some(s) = relink {
        Some(Arc::new(s))
    } else if old.is_none() {
        safe(app.state::<ContextRegistry>().sources.lock())?
            .get(id)
            .cloned()
    } else {
        None
    };
    let mut row = old.clone().unwrap_or_default();
    let mut image = None;
    if let Some(s) = source {
        if replacing {
            check(old.as_ref().is_some_and(|m| m["kind"] == s.meta["kind"]))?;
        }
        row = s.meta.clone();
        row["id"] = json!(id);
        if let Some(ref previous) = old {
            for key in ["user_note", "linked_goal_id", "created_at"] {
                row[key] = previous[key].clone()
            }
        }
        if let Some(path) = &s.path {
            row["source_path"] = json!(path)
        }
        if !s.image.is_empty() {
            let rel = managed(id)?;
            let path = safe(app.path().app_data_dir())?.join(&rel);
            safe(fs::create_dir_all(path.parent().unwrap()))?;
            let tmp = path.with_extension("tmp");
            safe(fs::write(&tmp, &s.image))?;
            image = Some((tmp, path));
            row["managed_rel_path"] = json!(rel);
        }
        if row["kind"] == "paste" {
            row["kind"] = json!("note");
            row["note_text"] = json!(s.body)
        }
    } else if old.is_none() {
        check(edit["note_text"].is_string())?;
        row = json!({"id":id,"name":"文字备忘","kind":"note","created_at":now_ms()});
    }
    for key in ["name", "user_note", "linked_goal_id"] {
        if let Some(v) = edit.get(key) {
            row[key] = v.clone()
        }
    }
    if row["kind"] == "note" {
        let note = redact(
            edit["note_text"]
                .as_str()
                .or_else(|| row["note_text"].as_str())
                .unwrap_or_default(),
        );
        row["summary"] = json!(clipped(&note, 120));
        row["note_text"] = json!(note);
    }
    row["updated_at"] = json!(now_ms());
    let result = db.write(|c| {
        if db::material(c, id)? != old {
            return Err(rusqlite::Error::InvalidQuery);
        }
        db::put_material(c, &row, false)?;
        if let Some((tmp, path)) = &image {
            fs::rename(tmp, path).map_err(|_| rusqlite::Error::InvalidQuery)?
        }
        Ok(())
    });
    if let Some((tmp, _)) = image {
        let _ = fs::remove_file(tmp);
    }
    result?;
    forget(app, id);
    Ok(())
}
pub(crate) fn delete(app: &AppHandle, id: &str) -> Out<()> {
    let db = app.state::<Db>();
    let mut image = false;
    db.write(|c| {
        let row = db::material(c, id)?.ok_or(rusqlite::Error::InvalidQuery)?;
        image = row["managed_rel_path"].is_string();
        c.execute("DELETE FROM material_library WHERE id=?", [id])?;
        Ok(())
    })?;
    forget(app, id);
    if image {
        let path = safe(app.path().app_data_dir())?.join(managed(id)?);
        if path.exists() {
            safe(fs::remove_file(path))?
        }
    }
    Ok(())
}
pub(crate) fn reset(
    app: &AppHandle,
    action: impl FnOnce(&rusqlite::Connection) -> rusqlite::Result<()>,
) -> Out<()> {
    let mut images = Vec::new();
    app.state::<Db>().write(|c| {
        images = c
            .prepare("SELECT id FROM material_library WHERE managed_rel_path IS NOT NULL")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<_>>()?;
        action(c)
    })?;
    let registry = app.state::<ContextRegistry>();
    safe(registry.sources.lock())?.clear();
    safe(registry.budgets.lock())?.clear();
    let dir = safe(app.path().app_data_dir())?;
    for id in images {
        if let Ok(rel) = managed(&id) {
            let _ = fs::remove_file(dir.join(rel));
        }
    }
    Ok(())
}
fn register(app: &AppHandle, s: Source) -> Out<Value> {
    let meta = s.meta.clone();
    safe(app.state::<ContextRegistry>().sources.lock())?
        .insert(meta["id"].as_str().unwrap().to_owned(), Arc::new(s));
    Ok(meta)
}
fn paths(app: &AppHandle, files: Vec<PathBuf>) -> Out<Vec<Value>> {
    let mut list = Vec::new();
    let mut images = 0;
    for path in files.into_iter().take(8) {
        let s = Source::parse(&path)?;
        if s.meta["kind"] == "image" {
            images += 1;
            check(images <= 4)?;
        }
        list.push(s);
    }
    list.into_iter().map(|s| register(app, s)).collect()
}
#[tauri::command]
pub fn set_context_drop_target(app: AppHandle, target: Value) -> Out<()> {
    *safe(app.state::<ContextRegistry>().target.lock())? = target;
    Ok(())
}
pub fn dropped(app: &AppHandle, files: Vec<PathBuf>) {
    let Ok(target) = app
        .state::<ContextRegistry>()
        .target
        .lock()
        .map(|v| v.clone())
    else {
        return;
    };
    if target.is_null() || target["scope"] == "none" {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let event = match paths(&app, files) {
            Ok(sources) => json!({"capturedTarget":target,"sources":sources}),
            Err(e) => json!({"capturedTarget":target,"sources":[],"error":e}),
        };
        let _ = app.emit_to("main", "context:dropped", event);
    });
}
#[tauri::command]
pub async fn pick_context_files(app: AppHandle) -> Out<Vec<Value>> {
    blocking(move || {
        let files = app
            .dialog()
            .file()
            .blocking_pick_files()
            .unwrap_or_default();
        paths(
            &app,
            files
                .into_iter()
                .filter_map(|f| f.into_path().ok())
                .collect(),
        )
    })
    .await
}
#[tauri::command]
pub async fn pick_context_folder(app: AppHandle) -> Out<Vec<Value>> {
    blocking(move || {
        let files = app
            .dialog()
            .file()
            .blocking_pick_folder()
            .and_then(|p| p.into_path().ok());
        paths(&app, files.into_iter().collect())
    })
    .await
}
#[tauri::command]
pub async fn relink_library_material(app: AppHandle, id: String) -> Out<()> {
    blocking(move || {
        let row = {
            let db = app.state::<Db>();
            let c = safe(db.0.lock())?;
            safe(db::material(&c, &id))?.ok_or(MISSING)?
        };
        let dialog = app.dialog().file();
        let selection = if row["kind"] == "folder" {
            dialog.blocking_pick_folder()
        } else {
            dialog.blocking_pick_file()
        };
        if let Some(f) = selection {
            let s = Source::parse(&safe(f.into_path())?)?;
            save(&app, json!({"id":id}), Some(s))?;
        }
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn register_context_paste(app: AppHandle, text: String, name: String) -> Out<Value> {
    blocking(move || {
        check(text.chars().count() <= 20000)?;
        let mut s = Source::new(&name, "paste");
        s.set_text(&text, false, 20000);
        register(&app, s)
    })
    .await
}
#[tauri::command]
pub async fn register_context_image_bytes(
    app: AppHandle,
    bytes: Vec<u8>,
    name: String,
) -> Out<Value> {
    blocking(move || register(&app, Source::image(&name, &bytes)?)).await
}
#[tauri::command]
pub async fn list_context_entries(
    app: AppHandle,
    id: String,
    subpath: String,
    max_depth: usize,
) -> Out<Value> {
    blocking(move || Ok(resolve(&app, &id)?.entries()?.page(&subpath, max_depth))).await
}
// Keep offsets in characters; exclude markers intersected by either boundary.
fn excerpt(body: &str, start: usize, limit: usize) -> String {
    let chars: Vec<char> = body.chars().collect();
    let boundary = |offset: usize, is_start: bool| {
        let at = offset.min(chars.len());
        for marker in ["[已隐去]", "[本机路径]"] {
            let token: Vec<char> = marker.chars().collect();
            for i in at.saturating_sub(token.len() - 1)..at {
                if chars[i..].starts_with(&token) {
                    return if is_start { i + token.len() } else { i };
                }
            }
        }
        at
    };
    let left = boundary(start, true);
    let right = boundary(start.saturating_add(limit), false);
    chars[left.min(right)..right].iter().collect()
}
#[tauri::command]
pub async fn read_context_excerpt(
    app: AppHandle,
    id: String,
    subpath: Option<String>,
    start_offset: usize,
    max_chars: usize,
) -> Out<Value> {
    blocking(move || {
        let s = resolve(&app, &id)?;
        let sub = subpath.as_deref().unwrap_or_default();
        if !sub.is_empty() {
            check(s.entries()?.entries.iter().any(|p| p == sub))?
        }
        let (body, truncated) = s.read(&app, &id, sub)?;
        let text = excerpt(&body, start_offset, max_chars.min(3500));
        let more = body.chars().count() > start_offset.saturating_add(max_chars.min(3500));
        let mut result = json!({"text":text,"truncated":truncated||more});
        if let Some(path) = subpath {
            result["subpath"] = json!(path)
        }
        for key in ["image_data_url", "parse_warning"] {
            if let Some(value) = s.meta.get(key) {
                result[key] = value.clone()
            }
        }
        Ok(result)
    })
    .await
}
#[tauri::command]
pub async fn search_context_text(
    app: AppHandle,
    id: String,
    query: String,
    max_hits: usize,
) -> Out<Vec<Value>> {
    blocking(move || {
        check(!query.trim().is_empty())?;
        let s = resolve(&app, &id)?;
        let mut entries = s.entries()?.entries;
        if !s.body.is_empty() {
            entries.push(String::new())
        }
        let mut left = M;
        let mut hits = vec![];
        for path in entries.into_iter().take(300) {
            if hits.len() >= max_hits.min(20) {
                break;
            }
            if s.meta["kind"] == "folder" {
                let n = fs::metadata(s.path.as_ref().unwrap().join(&path))
                    .map(|m| m.len().min(64 * K))
                    .unwrap_or(0);
                if n > left {
                    break;
                }
                left -= n;
            }
            let Ok((text, _)) = s.read(&app, &id, &path) else {
                continue;
            };
            if let Some(i) = text.find(&query) {
                let excerpt = excerpt(&text, text[..i].chars().count().saturating_sub(80), 240);
                let mut hit = json!({"text":excerpt,"truncated":true});
                if !path.is_empty() {
                    hit["subpath"] = json!(path)
                }
                hits.push(hit);
            }
        }
        Ok(hits)
    })
    .await
}
#[tauri::command]
pub fn revoke_context_sources(app: AppHandle, ids: Vec<String>) {
    for id in ids {
        forget(&app, &id)
    }
}
