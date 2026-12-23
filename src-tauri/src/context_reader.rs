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

    fn check_temporary_replacement(archive: bool) {
        let tmp = Dir::new();
        let registry = ContextRegistry::default();
        let create = |entry: &str| {
            if archive {
                tmp.zip("project.zip", &[(entry, "content")])
            } else {
                let path = tmp.0.join("project");
                fs::create_dir(&path).unwrap();
                fs::write(path.join(entry), "content").unwrap();
                path
            }
        };
        let path = create("original.ts");
        let source = Source::parse(&path).unwrap();
        let id = source.meta["id"].as_str().unwrap().to_owned();
        registry
            .sources
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(source));
        registry
            .budgets
            .lock()
            .unwrap()
            .entry(id.clone())
            .or_default();
        let moved = tmp.0.join("moved");
        {
            let view = resolve_temporary(&registry, &id).unwrap();
            assert_eq!(view.entries("", 4).unwrap().entries, ["original.ts"]);
            #[cfg(windows)]
            assert!(fs::rename(&path, &moved).is_err());
        }
        fs::rename(&path, &moved).unwrap();
        create("replacement.ts");
        assert_eq!(
            resolve_temporary(&registry, &id).err().as_deref(),
            Some(MISSING)
        );
        assert!(!registry.budgets.lock().unwrap().contains_key(&id));
        fs::rename(&path, tmp.0.join("replacement")).unwrap();
        fs::rename(&moved, &path).unwrap();
        assert_eq!(
            resolve_temporary(&registry, &id).err().as_deref(),
            Some(MISSING)
        );
    }

    #[test]
    fn temporary_folder_rejects_same_name_replacement() {
        check_temporary_replacement(false);
    }

    #[test]
    fn temporary_zip_rejects_same_name_replacement() {
        check_temporary_replacement(true);
    }

    #[test]
    fn same_name_replacement_file_or_folder_cannot_inherit_authorization() {
        for directory in [false, true] {
            let tmp = Dir::new();
            let path = tmp.0.join(if directory { "project" } else { "code.ts" });
            let moved = tmp.0.join("original");
            let create = |text: &str| {
                if directory {
                    fs::create_dir(&path).unwrap();
                    fs::write(path.join("code.ts"), text).unwrap();
                } else {
                    fs::write(&path, text).unwrap();
                }
            };
            create("original");
            let db = db::init(rusqlite::Connection::open_in_memory().unwrap()).unwrap();
            let authorize = || {
                let source = Source::parse(&path).unwrap();
                assert!(source.meta.get("source_identity").is_none());
                let mut row = source.meta.clone();
                row["id"] = json!("authorized");
                source.bind_path(&mut row);
                db.write(|c| db::put_material(c, &row, false)).unwrap();
            };
            let readable = || {
                let c = db.0.lock().unwrap();
                let row = db::material(&c, "authorized").unwrap().unwrap();
                db::source_guard(&c, &row).unwrap().is_some()
            };
            authorize();
            assert!(readable());
            #[cfg(windows)]
            {
                let c = db.0.lock().unwrap();
                let row = db::material(&c, "authorized").unwrap().unwrap();
                let _guard = db::source_guard(&c, &row).unwrap().unwrap();
                assert!(fs::rename(&path, &moved).is_err());
            }
            fs::rename(&path, &moved).unwrap();
            // Replace before the next check: the original path has never been observed missing.
            create("different content");
            assert!(!readable());
            if directory {
                fs::remove_dir_all(&path).unwrap()
            } else {
                fs::remove_file(&path).unwrap()
            }
            fs::rename(&moved, &path).unwrap();
            assert!(!readable());
            authorize();
            assert!(readable());
        }
    }

    #[test]
    fn relink_keeps_task_links_but_not_old_authority() {
        let mut row = json!({"source_path":"new"});
        restore_library_metadata(
            &mut row,
            &json!({"source_path":"old","linked_task_ids":["a","b"],"created_at":7}),
        );
        assert_eq!(
            row,
            json!({"source_path":"new","linked_task_ids":["a","b"],"created_at":7})
        );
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
        let page = folder(&dir.0, "", 4).unwrap().page("", 4);
        assert_eq!(page["entries"].as_array().unwrap().len(), 120);
        assert_eq!(page["truncated"], true);
        let paths = Listing {
            entries: vec!["src/main.rs".into()],
            truncated: false,
        };
        assert_eq!(paths.page("", 1)["truncated"], true);
    }
    #[test]
    fn canonical_names_recheck_sensitive_components() {
        let dir = Dir::new();
        let root = dir.0.canonicalize().unwrap();
        for (real, alias) in [("node_modules", "NODE_M~1"), (".git", "GIT~1")] {
            let path = root.join(real);
            fs::create_dir(&path).unwrap();
            fs::write(path.join("read.ts"), "hidden").unwrap();
            assert!(valid_path(alias));
            assert!(canonical_child(&root, path.clone()).is_err());
            assert!(canonical_child(&root, path.join("read.ts")).is_err());
            // On volumes with 8.3 enabled this is an actual alias; otherwise
            // the canonical checks above still exercise the expanded names.
            assert!(child(&root, &format!("{alias}/read.ts")).is_err());
        }
        let nested = root.join("long-archive-name.zip");
        fs::write(&nested, "hidden").unwrap();
        assert!(canonical_child(&root, nested).is_err());
    }
    #[test]
    fn zip_page_counts_deep_matches_before_filtering() {
        let mut entries = vec!["other/file.ts".to_owned()];
        entries.extend((0..399).map(|i| format!("src/deep/{i}")));
        entries.extend(["src/400.ts".into(), "src/401.ts".into()]);
        let page = Listing {
            entries,
            truncated: false,
        }
        .page("src", 1);
        assert_eq!(page, json!({"entries":["src/400.ts"],"truncated":true}));
    }
    #[test]
    fn zip_rejects_padded_deflate() {
        let dir = Dir::new();
        for text in ["A".repeat(60000), "normal text".to_string()] {
            let path = dir.zip("padded.zip", &[("code.ts", &text)]);
            let mut bytes = fs::read(&path).unwrap();
            let end = bytes.len() - 22;
            let central =
                u32::from_le_bytes(bytes[end + 16..end + 20].try_into().unwrap()) as usize;
            let packed =
                u32::from_le_bytes(bytes[central + 20..central + 24].try_into().unwrap()) + 1024;
            bytes[18..22].copy_from_slice(&packed.to_le_bytes());
            bytes[central + 20..central + 24].copy_from_slice(&packed.to_le_bytes());
            bytes[end + 16..end + 20].copy_from_slice(&((central + 1024) as u32).to_le_bytes());
            bytes.splice(central..central, [0; 1024]);
            fs::write(&path, bytes).unwrap();
            let (mut z, _) = archive(&path, false).unwrap();
            let mut used = 0;
            assert!(zip_text(&mut z, "code.ts", &mut used).is_err());
            assert_eq!(used, text.len() as u64);
        }
    }
    #[test]
    fn pdf_adjacent_numbers_and_operators_exhaust_budget_before_decode() {
        let mut parser = pdf_objects::Parser::default();
        parser.syntax(&b"1w".repeat(60_000), false).unwrap();
        assert!(parser.syntax(b"1w", false).is_err());

        let body = "1w".repeat(120_001);
        assert!(pdf_objects::Parser::default()
            .syntax(body.as_bytes(), false)
            .is_err());
        let dir = Dir::new();
        let path = dir.0.join("adjacent.pdf");
        make_pdf(&path, &body);
        assert!(pdf(&path).is_err());
        assert!(Source::parse(&path).unwrap().meta["parse_warning"].is_string());
    }
    #[test]
    fn pdf_shared_syntax_budget_and_indirect_lengths() {
        let mut parser = pdf_objects::Parser::default();
        let arrays = "[]".repeat(60001);
        parser.syntax(arrays.as_bytes(), true).unwrap();
        assert!(parser.syntax(arrays.as_bytes(), false).is_err());
        for tokens in ["null".repeat(120001), "0\0".repeat(120001)] {
            assert!(pdf_objects::Parser::default()
                .syntax(tokens.as_bytes(), false)
                .is_err());
        }
        let dir = Dir::new();
        let path = dir.0.join("length.pdf");
        make_pdf(&path, &"[]".repeat(120001));
        assert!(pdf(&path).is_err());
        let content = "BT (indirect body) Tj ET";
        for length in [content.len().to_string(), "999999".into(), "9 0 R".into()] {
            let mut data = "%PDF-1.7\n".to_string();
            let mut rows = "0000000000 65535 f \n".to_string();
            for (i, obj) in [
                "<</Type/Catalog/Pages 2 0 R>>".to_string(),
                "<</Type/Pages/Kids[3 0 R]/Count 1>>".into(),
                "<</Type/Page/Parent 2 0 R/Contents 4 0 R>>".into(),
                format!("<</Length 5 0 R>>\nstream\n{content}\nendstream"),
                length.clone(),
            ]
            .iter()
            .enumerate()
            {
                rows.push_str(&format!("{:010} 00000 n \n", data.len()));
                data.push_str(&format!("{} 0 obj\n{obj}\nendobj\n", i + 1));
            }
            let off = data.len();
            data.push_str(&format!(
                "xref\n0 6\n{rows}trailer\n<</Root 1 0 R/Size 6>>\nstartxref\n{off}\n%%EOF\n"
            ));
            fs::write(&path, data).unwrap();
            if length == content.len().to_string() {
                assert!(pdf(&path).unwrap().0.contains("indirect body"));
            } else {
                assert!(pdf(&path).is_err());
            }
        }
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
        let listing = folder(&dir.0, "", 4).unwrap();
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
        let (mut z, _) = archive(&zip, false).unwrap();
        let (body, _) = zip_text(&mut z, "src/a.ts", &mut used).unwrap();
        assert!(!body.contains("hidden"));
        assert!(zip_text(&mut z, "../outside", &mut used).is_err());
        assert!(zip_text(&mut z, "bomb.txt", &mut used).is_err());
        let doc = dir.zip(
            "报告.docx",
            &[("word/document.xml", "<w:p><w:t>计划 &amp; 时间</w:t></w:p>")],
        );
        assert!(office(&doc).unwrap().contains("计划 & 时间"));
        let bomb = dir.zip("bad.xlsx", &[("xl/sharedStrings.xml", &"a".repeat(200000))]);
        assert!(office(&bomb).is_err());
    }
    #[test]
    fn gif_first_frame_is_bounded_before_decode() {
        let mut gif = b"GIF89a".to_vec();
        gif.extend_from_slice(&[
            10, 0, 10, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, 0x21, 0xfe, 2, 1, 2, 1, 3, 0, 0x2c,
            0, 0, 0, 0, 10, 0, 10, 0, 0,
        ]);
        check_gif_frame(&gif).unwrap();
        assert!(check_gif_frame(&gif[..gif.len() - 1]).is_err());
        gif[32..34].copy_from_slice(&5000u16.to_le_bytes());
        gif[34..36].copy_from_slice(&5001u16.to_le_bytes());
        assert_eq!(
            Source::image("bad.gif", &gif).err().as_deref(),
            Some("图片尺寸过大或无法识别")
        );
        gif[34..36].copy_from_slice(&5000u16.to_le_bytes());
        gif[28] = 1;
        assert!(check_gif_frame(&gif).is_err());
    }
    #[test]
    fn images_keep_png_and_slice_with_overlap() {
        for (w, h, count) in [
            (800, 600, 1),
            (450, 3800, 3),
            (3800, 450, 3),
            (450, 7000, 4),
        ] {
            let img =
                image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x.max(y) / 128) as u8, 0, 0]));
            let mut bytes = Cursor::new(Vec::new());
            img.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
            let s = Source::image("test.png", bytes.get_ref()).unwrap();
            assert_eq!(s.image, *bytes.get_ref());
            if count == 1 {
                assert_eq!(s.meta["image_data_url"], image_url("png", bytes.get_ref()));
                continue;
            }
            let urls = s.meta["image_data_urls"].as_array().unwrap();
            assert_eq!(urls.len(), count);
            assert_eq!(s.meta["image_data_url"], urls[0]);
            assert_eq!(s.meta["truncated"], h == 7000);
            assert_eq!(s.meta["parse_warning"].is_string(), h == 7000);
            for (i, url) in urls.iter().enumerate() {
                let data = STANDARD
                    .decode(
                        url.as_str()
                            .unwrap()
                            .strip_prefix("data:image/png;base64,")
                            .unwrap(),
                    )
                    .unwrap();
                let part = image::load_from_memory(&data).unwrap().to_rgb8();
                let len = (w.max(h) - i as u32 * 1280).min(1400);
                assert_eq!(part.dimensions(), if w > h { (len, h) } else { (w, len) });
                assert_eq!(part.get_pixel(0, 0)[0], i as u8 * 10);
            }
        }
        assert!(Source::image("bad", b"bad").is_err());
    }
    #[test]
    fn large_repo_and_lazy_folder() {
        let dir = Dir::new();
        let deep = "repo/src/components/ui/forms/widgets/Button.tsx";
        let names: Vec<_> = (0..610).map(|i| format!("src/{i}.ts")).collect();
        let mut items: Vec<_> = names.iter().map(|n| (n.as_str(), "ok")).collect();
        let snippet = "function sum(a,b){ return a+b; }\n".repeat(110);
        items.extend([("node_modules/x.js", "ignored"), (deep, snippet.as_str())]);
        let path = dir.zip("repo.zip", &items);
        let source = Source::parse(&path).unwrap();
        assert_eq!(source.meta["entry_count"], 611);
        let root = source.entries("", 4).unwrap().page("", 4);
        assert_eq!(root["entries"].as_array().unwrap().len(), 120);
        assert_eq!(root["truncated"], true);
        let sub = "repo/src/components";
        let page = source.entries(sub, 4).unwrap().page(sub, 4);
        assert_eq!(page, json!({"entries":[deep],"truncated":false}));
        let (mut z, _) = archive(&path, false).unwrap();
        let ratio = snippet.len() as u64 / z.by_name(deep).unwrap().compressed_size();
        assert!((31..=100).contains(&ratio));
        assert_eq!(
            zip_text(&mut z, deep, &mut 0).unwrap().0,
            snippet.trim_end()
        );
        assert!(zip_text(&mut z, deep, &mut (M - 1)).is_err());
        let root = dir.0.canonicalize().unwrap();
        fs::create_dir_all(root.join(deep).parent().unwrap()).unwrap();
        fs::write(root.join(deep), "deep text").unwrap();
        assert!(folder(&root, "", 4).unwrap().truncated);
        assert_eq!(folder(&root, sub, 4).unwrap().entries, vec![deep]);
        assert_eq!(folder(&root, "", 12).unwrap().entries, vec![deep]);
        assert_eq!(code(&child(&root, deep).unwrap()).unwrap().0, "deep text");
        for bad in [
            "../outside",
            "repo/../src",
            "node_modules",
            "/absolute",
            "a/b/c/d/e/f/g/h/i/j/k/l/m",
        ] {
            assert!(folder(&root, bad, 4).is_err());
        }
        let link = root.join("alias");
        #[cfg(windows)]
        let result = std::os::windows::fs::symlink_dir(root.join("repo"), &link);
        #[cfg(unix)]
        let result = std::os::unix::fs::symlink(root.join("repo"), &link);
        if result.is_ok() {
            assert!(folder(&root, "alias", 4).is_err());
        }
    }
    #[test]
    fn specific_errors_and_modern_pdf() {
        let dir = Dir::new();
        for (name, size, message) in [
            ("file.rar", 0, "暂仅支持 .zip"),
            ("file.7z", 0, "暂仅支持 .zip"),
            ("file.zip", 50 * M + 1, "ZIP 超过 50 MB"),
            ("file.pdf", 10 * M + 1, "PDF 超过 10 MB"),
            ("file.docx", 10 * M + 1, "Office 文件超过 10 MB"),
            ("file.png", 20 * M + 1, "图片超过 20 MB"),
            ("file.bin", 1, BINARY),
        ] {
            let path = dir.0.join(name);
            File::create(&path).unwrap().set_len(size).unwrap();
            assert!(Source::parse(&path).err().unwrap().contains(message));
        }
        let locked = dir.zip("locked.zip", &[("code.ts", "ok")]);
        let mut bytes = fs::read(&locked).unwrap();
        bytes[6] |= 1;
        fs::write(&locked, bytes).unwrap();
        assert_eq!(Source::parse(&locked).err().unwrap(), ENCRYPTED);
        let bad = dir.0.join("not-utf8.txt");
        fs::write(&bad, [255]).unwrap();
        assert_eq!(Source::parse(&bad).err().unwrap(), BINARY);
        let path = dir.0.join("modern.pdf");
        make_pdf(&path, "BT (modern) Tj ET");
        let mut doc = lopdf::Document::load(&path).unwrap();
        doc.version = "1.7".into();
        doc.save_modern(&mut File::create(&path).unwrap()).unwrap();
        assert!(pdf(&path).unwrap().0.contains("modern"));
        use lopdf::{dictionary, Stream};
        make_pdf(&path, "BT /F1 12 Tf <000100020003> Tj ET");
        let mut doc = lopdf::Document::load(&path).unwrap();
        let cmap=doc.add_object(Stream::new(dictionary!{},b"1 beginbfchar\n<0001> <4E2D>\nendbfchar\n1 beginbfrange\n<0002> <0003> <0041>\nendbfrange".to_vec()));
        let font =
            doc.add_object(dictionary! {"Type"=>"Font","Encoding"=>"Identity-H","ToUnicode"=>cmap});
        let page = doc.page_iter().next().unwrap();
        doc.get_dictionary_mut(page)
            .unwrap()
            .set("Resources", dictionary! {"Font"=>dictionary!{"F1"=>font}});
        doc.save_modern(&mut File::create(&path).unwrap()).unwrap();
        assert!(pdf(&path).unwrap().0.contains("中AB"));
        make_pdf(&path, "BT (revision) Tj ET");
        let mut bytes = fs::read(&path).unwrap();
        let prev = String::from_utf8_lossy(&bytes)
            .rsplit("startxref")
            .next()
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .to_owned();
        let off = bytes.len();
        let update=format!("xref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 5 /Prev {prev} >>\nstartxref\n{off}\n%%EOF\n");
        bytes.extend_from_slice(update.as_bytes());
        fs::write(&path, &bytes).unwrap();
        assert!(pdf(&path).unwrap().0.contains("revision"));
        bytes.truncate(off);
        bytes.extend_from_slice(update.replace("/Size", "/Encrypt 9 0 R /Size").as_bytes());
        fs::write(&path, bytes).unwrap();
        assert_eq!(Source::parse(&path).err().unwrap(), ENCRYPTED);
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
        assert!(pdf_objects::Parser::default()
            .syntax(&[b'['; 100], false)
            .is_err());
        make_pdf(&path, "q Q");
        assert!(Source::parse(&path).unwrap().meta["parse_warning"].is_string());
        make_pdf(&path, &format!("BT ({}) Tj ET", "a".repeat(512 * 1024)));
        assert!(Source::parse(&path).unwrap().meta["parse_warning"].is_string());
    }
}

type Out<T> = Result<T, String>;
const K: u64 = 1024;
const M: u64 = 1024 * K;
const WARNING: &str = "文件格式损坏或无法安全读取，请检查文件后重试";
const BINARY: &str = "暂不支持直接读取这类二进制文件，可复制文字或截图添加";
const ENCRYPTED: &str = "这份文件已加密保护，无法直接读取，请解密或复制/截图重点内容";
const BOMB: &str = "压缩文件展开过大，已停止读取，请解压后添加文件夹";
const PDF_LIMIT: &str = "PDF 超过 10 MB，请拆分后再添加";
const IMAGE_LIMIT: &str = "图片超过 20 MB，请缩小后再添加";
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
fn valid_path(path: &str) -> bool {
    path.encode_utf16().count() <= 512
        && path.split('/').count() <= 12
        && path.split('/').all(allowed)
}
fn virtual_file(path: &str) -> bool {
    valid_path(path)
        && !matches!(
            ext(Path::new(path)).as_str(),
            "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "docx" | "xlsx" | "pptx" | "odt"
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
        let mut visited = 0;
        for path in self.entries {
            if !subpath.is_empty() && !path.starts_with(&prefix) {
                continue;
            }
            visited += 1;
            if entries.len() >= 120
                || path
                    .strip_prefix(&prefix)
                    .unwrap_or(&path)
                    .split('/')
                    .count()
                    > max_depth.min(4)
            {
                truncated = true;
            } else {
                entries.push(path);
            }
            if visited == 400 {
                truncated = true;
                break;
            }
        }
        json!({"entries": entries, "truncated": truncated})
    }
}
// A Windows short name can look harmless while resolving to a blocked component.
fn canonical_child(root: &Path, real: PathBuf) -> Out<PathBuf> {
    let relative = safe(real.strip_prefix(root))?
        .to_str()
        .ok_or(WARNING)?
        .replace('\\', "/");
    check(if real.is_dir() {
        valid_path(&relative)
    } else {
        virtual_file(&relative)
    })?;
    Ok(real)
}
fn child(root: &Path, sub: &str) -> Out<PathBuf> {
    check(regular(root) && safe(root.canonicalize())? == root)?;
    let mut path = root.to_owned();
    if !sub.is_empty() {
        check(valid_path(sub))?;
        for part in sub.split('/') {
            path.push(part);
            check(regular(&path))?;
            path = canonical_child(root, safe(path.canonicalize())?)?;
        }
    }
    Ok(path)
}
fn folder(root: &Path, sub: &str, depth: usize) -> Out<Listing> {
    fn walk(root: &Path, dir: &Path, depth: usize, left: &mut usize, out: &mut Listing) -> Out<()> {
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
            let Ok(real) = safe(p.canonicalize()).and_then(|real| canonical_child(root, real))
            else {
                continue;
            };
            if real.is_dir() {
                if depth > 1 {
                    let _ = walk(root, &real, depth - 1, left, out);
                } else {
                    out.truncated = true;
                }
            } else {
                out.entries.push(
                    safe(real.strip_prefix(root))?
                        .to_string_lossy()
                        .replace('\\', "/"),
                );
            }
        }
        Ok(())
    }
    check(regular(root))?;
    let root = safe(root.canonicalize())?;
    let mut out = Listing::default();
    let dir = child(&root, sub)?;
    let base = if sub.is_empty() {
        0
    } else {
        sub.split('/').count()
    };
    let depth = depth.min(12 - base);
    if depth == 0 {
        out.truncated = safe(fs::read_dir(dir))?.next().is_some();
    } else {
        walk(&root, &dir, depth, &mut 400, &mut out)?;
    }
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
    if safe(file.metadata())?.len() > n {
        return Err(match ext(path).as_str() {
            "zip" => "ZIP 超过 50 MB，请解压后直接「添加文件夹」",
            "pdf" => PDF_LIMIT,
            "docx" | "xlsx" | "pptx" | "odt" => "Office 文件超过 10 MB，请拆分后再添加",
            _ => IMAGE_LIMIT,
        }
        .into());
    }
    Ok(file)
}
fn utf8(bytes: &[u8]) -> Out<&str> {
    if bytes.contains(&0) {
        return Err(BINARY.into());
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => Ok(s),
        Err(e) if e.error_len().is_none() && bytes.len() == 65536 => {
            safe(std::str::from_utf8(&bytes[..e.valid_up_to()]))
        }
        _ => Err(BINARY.into()),
    }
}
fn code(path: &Path) -> Out<(String, bool)> {
    code_budget(path, &mut (64 * K))
}
fn code_budget(path: &Path, left: &mut u64) -> Out<(String, bool)> {
    let file = open(path, u64::MAX)?;
    let size = safe(file.metadata())?.len();
    let truncated = size > 64 * K;
    let n = size.min(64 * K);
    check(n <= *left)?;
    *left -= n;
    let mut bytes = vec![];
    safe(file.take(n).read_to_end(&mut bytes))?;
    Ok((utf8(&bytes)?.to_owned(), truncated))
}
type Archive = ZipArchive<Cursor<Vec<u8>>>;

// ZipArchive::new eagerly indexes the entire central directory. Compact only
// approved records in place before handing it to zip; local offsets stay intact.
fn archive(path: &Path, office: bool) -> Out<(Archive, bool)> {
    let limit = if office { 10 * M } else { 50 * M };
    let mut data = bounded(open(path, limit)?, limit)?;
    fn u16_at(b: &[u8], i: usize) -> usize {
        u16::from_le_bytes([b[i], b[i + 1]]) as usize
    }
    fn u32_at(b: &[u8], i: usize) -> usize {
        u32::from_le_bytes(b[i..i + 4].try_into().unwrap()) as usize
    }
    let end = (data.len().saturating_sub(65557)..data.len().saturating_sub(21))
        .rev()
        .find(|&i| {
            data[i..].starts_with(b"PK\x05\x06") && i + 22 + u16_at(&data, i + 20) == data.len()
        })
        .ok_or(WARNING)?;
    let mut count = u16_at(&data, end + 10);
    let mut start = u32_at(&data, end + 16);
    // Small ZIP64 archives can still have > 65,535 entries.
    if end >= 20 && data[end - 20..].starts_with(b"PK\x06\x07") {
        let record = u32_at(&data, end - 12);
        check(record + 56 <= end - 20 && data[record..].starts_with(b"PK\x06\x06"))?;
        count = u32_at(&data, record + 32);
        start = u32_at(&data, record + 48);
    }
    check(!office || count <= 500)?;
    check(start <= end)?;
    let (mut pos, mut dest, mut kept) = (start, start, 0u16);
    let mut truncated = count > 50_000;
    for _ in 0..count.min(50_000) {
        check(pos + 46 <= end && data[pos..].starts_with(b"PK\x01\x02"))?;
        let name_end = pos + 46 + u16_at(&data, pos + 28);
        let next = name_end + u16_at(&data, pos + 30) + u16_at(&data, pos + 32);
        check(next <= end)?;
        if data[pos + 8] & 1 != 0 {
            return Err(ENCRYPTED.into());
        }
        let name = String::from_utf8_lossy(&data[pos + 46..name_end]);
        if name.trim_end_matches('/').split('/').count() > 12 || name.encode_utf16().count() > 512 {
            truncated = true;
        } else if (office || virtual_file(&name)) && data[pos + 41] >> 4 != 10 {
            if kept == 5000 {
                truncated = true;
                break;
            }
            let local = u32_at(&data, pos + 42);
            check(local + 30 <= start && data[local..].starts_with(b"PK\x03\x04"))?;
            if data[local + 6] & 1 != 0 {
                return Err(ENCRYPTED.into());
            }
            let body = local + 30 + u16_at(&data, local + 26) + u16_at(&data, local + 28);
            check(body + u32_at(&data, pos + 20) <= start)?;
            data.copy_within(pos..next, dest);
            dest += next - pos;
            kept += 1;
        }
        pos = next;
    }
    data.truncate(dest);
    data.extend_from_slice(b"PK\x05\x06\0\0\0\0");
    data.extend_from_slice(&kept.to_le_bytes());
    data.extend_from_slice(&kept.to_le_bytes());
    data.extend_from_slice(&((dest - start) as u32).to_le_bytes());
    data.extend_from_slice(&(start as u32).to_le_bytes());
    data.extend_from_slice(&[0, 0]);
    let z = safe(ZipArchive::new(Cursor::new(data)))?;
    check(z.len() == kept as usize)?;
    Ok((z, truncated))
}
fn zip_names(path: &Path) -> Out<Listing> {
    let (z, truncated) = archive(path, false)?;
    Ok(Listing {
        entries: z
            .file_names()
            .filter(|p| virtual_file(p))
            .map(str::to_owned)
            .collect(),
        truncated,
    })
}
// Read raw members so the ratio uses DEFLATE's actual input cursor, not
// the central-directory length (which may include arbitrary trailing bytes).
fn member(z: &mut Archive, index: usize, left: &mut u64, office: bool) -> Out<(Vec<u8>, bool)> {
    let file = safe(z.by_index_raw(index))?;
    let (size, packed, crc) = (file.size(), file.compressed_size(), file.crc32());
    let (limit, ratio) = if office { (2 * M, 30) } else { (64 * K, 100) };
    if size > packed.saturating_mul(ratio)
        || *left == 0
        || size.min(limit) > *left
        || (office && size > limit)
    {
        return Err(BOMB.into());
    }
    let take = (limit + 1)
        .min(*left)
        .min(packed.saturating_mul(ratio).saturating_add(1));
    let mut buf = Vec::new();
    let (read, consumed) = match file.compression() {
        zip::CompressionMethod::Stored => {
            check(packed == size)?;
            let read = file.take(take).read_to_end(&mut buf);
            (read, buf.len() as u64)
        }
        zip::CompressionMethod::Deflated => {
            let mut decoder = flate2::read::DeflateDecoder::new(file);
            let read = decoder.by_ref().take(take).read_to_end(&mut buf);
            (read, decoder.total_in())
        }
        _ => return Err(WARNING.into()),
    };
    let produced = buf.len() as u64;
    *left -= produced;
    safe(read)?;
    if produced > consumed.saturating_mul(ratio) {
        return Err(BOMB.into());
    }
    check(produced == size.min(take))?;
    if produced == size {
        let mut actual = flate2::Crc::new();
        actual.update(&buf);
        check(consumed == packed && actual.sum() == crc)?;
    } else {
        check(!office && size > limit && produced >= limit)?;
    }
    buf.truncate(limit as usize);
    Ok((buf, size > limit))
}
fn zip_text(z: &mut Archive, name: &str, used: &mut u64) -> Out<(String, bool)> {
    check(virtual_file(name))?;
    let index = z.index_for_name(name).ok_or(WARNING)?;
    let mut left = M.saturating_sub(*used);
    let result = member(z, index, &mut left, false);
    *used = M - left;
    let (buf, truncated) = result?;
    Ok((redact(utf8(&buf)?), truncated))
}

fn office(path: &Path) -> Out<String> {
    use quick_xml::events::Event;
    let (mut z, _) = archive(path, true)?;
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
        let (data, _) = member(&mut z, i, &mut left, true)?;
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

fn check_gif_frame(bytes: &[u8]) -> Out<()> {
    let packed = *bytes.get(10).ok_or(WARNING)?;
    let mut i = 13;
    if packed & 0x80 != 0 {
        i += 3 * (2 << (packed & 7));
    }
    while bytes.get(i) == Some(&0x21) {
        i += 2; // extension introducer and label
        loop {
            let size = usize::from(*bytes.get(i).ok_or(WARNING)?);
            i += 1 + size;
            if size == 0 {
                break;
            }
        }
    }
    let descriptor = bytes.get(i..i + 10).ok_or(WARNING)?;
    check(descriptor[0] == 0x2c)?;
    let field = |n: usize| u64::from(u16::from_le_bytes([descriptor[n], descriptor[n + 1]]));
    let (left, top, w, h) = (field(1), field(3), field(5), field(7));
    if w == 0 || h == 0 || w * h > 25_000_000 || (left + w) * (top + h) > 25_000_000 {
        return Err("图片尺寸过大或无法识别".into());
    }
    Ok(())
}

fn image_url(format: &str, bytes: &[u8]) -> String {
    format!("data:image/{format};base64,{}", STANDARD.encode(bytes))
}

fn encode_image(img: &image::DynamicImage, limit: usize) -> Out<String> {
    let mut png = Cursor::new(Vec::new());
    safe(img.write_to(&mut png, image::ImageFormat::Png))?;
    if png.get_ref().len() <= limit {
        return Ok(image_url("png", png.get_ref()));
    }
    let rgb = img.to_rgb8();
    for quality in [90, 85, 75, 60, 40, 25, 10] {
        let mut data = vec![];
        safe(
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut data, quality)
                .encode_image(&rgb),
        )?;
        if data.len() <= limit {
            return Ok(image_url("jpeg", &data));
        }
    }
    Err(WARNING.into())
}

// Reader::read expands cross-reference and object streams without a caller
// budget. Use only its single-object parser, isolated to one physical span.
mod pdf_objects {
    use super::*;
    use lopdf::{xref::XrefEntry, Dictionary, Document, Object, ObjectId, Reader, Stream};
    use std::collections::BTreeMap;

    #[derive(Default)]
    pub(super) struct Parser {
        nodes: usize,
        lengths: HashMap<ObjectId, usize>,
    }
    impl Parser {
        // One cumulative budget for trailers, physical objects, object-stream
        // members and content operations. Never parse a candidate before charging it.
        pub(super) fn syntax(&mut self, bytes: &[u8], indirect: bool) -> Out<()> {
            let (mut depth, mut literal, mut i) = (0usize, 0usize, 0usize);
            while i < bytes.len() {
                let b = bytes[i];
                i += 1;
                if literal != 0 {
                    match b {
                        b'\\' => i += 1,
                        b'(' => literal += 1,
                        b')' => literal -= 1,
                        _ => {}
                    }
                    continue;
                }
                let separator =
                    |c: u8| c == 0 || c.is_ascii_whitespace() || b"()<>[]{}/%".contains(&c);
                // Content::decode accepts adjacent numbers and operators (e.g. 1w1w).
                let numeric = |c: u8| c.is_ascii_digit() || matches!(c, b'.' | b'+' | b'-');
                // lopdf also accepts adjoining primitive tokens without spaces.
                let primitive = match b {
                    b'n' => bytes[i..].starts_with(b"ull"),
                    b't' => bytes[i..].starts_with(b"rue"),
                    b'f' => bytes[i..].starts_with(b"alse"),
                    _ => false,
                };
                if matches!(b, b'[' | b'<' | b'(' | b'/')
                    || (!separator(b)
                        && (i == 1
                            || primitive
                            || separator(bytes[i - 2])
                            || (!indirect && numeric(b) != numeric(bytes[i - 2]))
                            || matches!(b, b'+' | b'-' | b'.')))
                {
                    self.nodes += 1;
                    check(self.nodes <= 120_000)?;
                }
                match b {
                    b'(' => literal = 1,
                    b'%' => {
                        while i < bytes.len() && !matches!(bytes[i], b'\r' | b'\n') {
                            i += 1;
                        }
                    }
                    b'[' => depth += 1,
                    b']' => depth = depth.saturating_sub(1),
                    b'<' if bytes.get(i) == Some(&b'<') => {
                        i += 1;
                        depth += 1;
                    }
                    b'>' if bytes.get(i) == Some(&b'>') => {
                        i += 1;
                        depth = depth.saturating_sub(1);
                    }
                    b's' if indirect && depth == 0 && bytes[i..].starts_with(b"tream") => break,
                    b'e' if indirect && depth == 0 && bytes[i..].starts_with(b"ndobj") => break,
                    _ => {}
                }
                check(depth <= 24)?;
            }
            Ok(())
        }
        fn object(&mut self, data: &[u8], id: ObjectId) -> Out<Object> {
            self.syntax(data, true)?;
            let mut document = Document::new();
            document.reference_table.insert(
                id.0,
                XrefEntry::Normal {
                    offset: 0,
                    generation: id.1,
                },
            );
            let reader = Reader {
                buffer: data,
                document,
                encryption_state: None,
                raw_objects: Default::default(),
            };
            let mut obj = safe(reader.get_object(id, &mut Default::default()))?;
            if let Object::Stream(stream) = &mut obj {
                if let Some(start) = stream.start_position.take() {
                    let reference =
                        safe(stream.dict.get(b"Length").and_then(Object::as_reference))?;
                    let length = *self.lengths.get(&reference).ok_or(WARNING)?;
                    let end = start.checked_add(length).ok_or(WARNING)?;
                    let payload = data.get(start..end).ok_or(WARNING)?;
                    let tail = &data[end..];
                    let tail = tail
                        .strip_prefix(b"\r\n")
                        .or_else(|| tail.strip_prefix(b"\n"))
                        .or_else(|| tail.strip_prefix(b"\r"))
                        .unwrap_or(tail);
                    check(tail.starts_with(b"endstream"))?;
                    stream.set_content(payload.to_vec());
                }
            }
            Ok(obj)
        }
        fn direct(&mut self, data: &[u8]) -> Out<Object> {
            let mut wrapped = b"1 0 obj ".to_vec();
            wrapped.extend_from_slice(data);
            let obj = self.object(&wrapped, (1, 0))?;
            check(!matches!(obj, Object::Stream(_)))?;
            Ok(obj)
        }
    }
    fn number(bytes: &[u8]) -> Out<usize> {
        safe(safe(std::str::from_utf8(bytes))?.parse())
    }
    fn integer(o: &Object) -> Out<usize> {
        safe(safe(o.as_i64())?.try_into())
    }

    pub(super) fn decode(s: &Stream, left: &mut u64) -> Out<Vec<u8>> {
        check(s.start_position.is_none())?;
        let limit = (*left).min(512 * K);
        let mut bytes = if s.dict.has(b"Filter") {
            check(safe(s.filters())? == [b"FlateDecode".as_slice()])?;
            bounded(flate2::read::ZlibDecoder::new(s.content.as_slice()), limit)?
        } else {
            check(s.content.len() as u64 <= limit)?;
            s.content.clone()
        };
        *left -= bytes.len() as u64;
        if let Ok(params) = s.dict.get(b"DecodeParms").and_then(Object::as_dict) {
            if let Ok(p) = params.get(b"Predictor").and_then(Object::as_i64) {
                if p != 1 {
                    check((10..=15).contains(&p) && s.dict.has_type(b"XRef"))?;
                    let width = integer(safe(params.get(b"Columns"))?)?;
                    check((1..=24).contains(&width))?;
                    bytes = safe(lopdf::filters::png::decode_frame(&bytes, 1, width))?;
                }
            }
        }
        Ok(bytes)
    }

    // Newest revision wins, including free entries. Never allocate from /Size.
    #[derive(Default)]
    struct Index {
        rows: HashMap<usize, (usize, usize, usize)>,
        scanned: usize,
    }
    impl Index {
        fn add(&mut self, id: usize, row: (usize, usize, usize)) -> Out<()> {
            self.scanned += 1;
            check(self.scanned <= 30_002 && id <= u32::MAX as usize)?;
            self.rows.entry(id).or_insert(row);
            check(self.rows.len() <= 15_001)
        }
        fn classic(&mut self, data: &[u8], parser: &mut Parser) -> Out<Dictionary> {
            let end = data
                .windows(7)
                .position(|w| w == b"trailer")
                .ok_or(WARNING)?;
            let mut words = data[4..end]
                .split(u8::is_ascii_whitespace)
                .filter(|w| !w.is_empty());
            while let Some(first) = words.next() {
                let first = number(first)?;
                let count = number(words.next().ok_or(WARNING)?)?;
                check(count <= 15001 && first <= u32::MAX as usize)?;
                for id in first..first + count {
                    let pos = number(words.next().ok_or(WARNING)?)?;
                    let generation = number(words.next().ok_or(WARNING)?)?;
                    let kind = match words.next() {
                        Some(b"n") => 1,
                        Some(b"f") => 0,
                        _ => return Err(WARNING.into()),
                    };
                    self.add(id, (kind, pos, generation))?;
                }
            }
            let trailer = parser.direct(&data[end + 7..])?;
            Ok(safe(trailer.as_dict())?.clone())
        }
        fn stream(&mut self, data: &[u8], left: &mut u64, parser: &mut Parser) -> Out<Dictionary> {
            let mut words = data
                .split(u8::is_ascii_whitespace)
                .filter(|w| !w.is_empty());
            let id = (
                safe(number(words.next().ok_or(WARNING)?)?.try_into())?,
                safe(number(words.next().ok_or(WARNING)?)?.try_into())?,
            );
            let obj = parser.object(data, id)?;
            let stream = safe(obj.as_stream())?;
            let d = &stream.dict;
            check(d.has_type(b"XRef"))?;
            if d.has(b"Encrypt") {
                return Err(ENCRYPTED.into());
            }
            let bytes = decode(stream, left)?;
            let widths = safe(d.get(b"W").and_then(Object::as_array))?;
            check(widths.len() == 3)?;
            let widths = [
                integer(&widths[0])?,
                integer(&widths[1])?,
                integer(&widths[2])?,
            ];
            check(widths.iter().all(|&n| n <= 8) && widths[1] > 0)?;
            let ranges = if let Ok(index) = d.get(b"Index") {
                let values = safe(index.as_array())?;
                check(values.len() <= 30002 && values.len() % 2 == 0)?;
                values.iter().map(integer).collect::<Out<Vec<_>>>()?
            } else {
                vec![0, integer(safe(d.get(b"Size"))?)?]
            };
            let mut pos = 0;
            for pair in ranges.chunks_exact(2) {
                check(pair[0] <= u32::MAX as usize && pair[1] <= 15001)?;
                for id in pair[0]..pair[0] + pair[1] {
                    let mut fields = [0; 3];
                    for (field, width) in fields.iter_mut().zip(widths) {
                        let part = bytes.get(pos..pos + width).ok_or(WARNING)?;
                        *field = part.iter().fold(0usize, |n, &b| (n << 8) | b as usize);
                        pos += width;
                    }
                    self.add(
                        id,
                        (
                            if widths[0] == 0 { 1 } else { fields[0] },
                            fields[1],
                            fields[2],
                        ),
                    )?;
                }
            }
            Ok(d.clone())
        }
    }
    fn unpack(
        doc: &mut Document,
        index: &Index,
        container: usize,
        s: &Stream,
        left: &mut u64,
        objects: &mut usize,
        parser: &mut Parser,
    ) -> Out<()> {
        let data = decode(s, left)?;
        let first = integer(safe(s.dict.get(b"First"))?)?;
        let count = integer(safe(s.dict.get(b"N"))?)?;
        check(count <= 15000 - *objects)?;
        *objects += count;
        let mut words = data
            .get(..first)
            .ok_or(WARNING)?
            .split(u8::is_ascii_whitespace)
            .filter(|w| !w.is_empty());
        let mut spans = Vec::with_capacity(count + 1);
        for _ in 0..count {
            let id = number(words.next().ok_or(WARNING)?)?;
            let offset = number(words.next().ok_or(WARNING)?)?;
            check(offset < data.len() - first)?;
            spans.push((id, first + offset));
        }
        spans.push((0, data.len()));
        for (i, pair) in spans.windows(2).enumerate() {
            let (id, start) = pair[0];
            let body = data.get(start..pair[1].1).ok_or(WARNING)?;
            if index.rows.get(&id) == Some(&(2, container, i)) {
                doc.objects.insert((id as u32, 0), parser.direct(body)?);
            }
        }
        Ok(())
    }
    // Browser/Office PDFs commonly store two-byte glyph IDs, not UTF-8.
    // Keep ranges compact: a single bfrange must never allocate its span.
    #[derive(Default)]
    pub(super) struct Glyphs {
        ranges: BTreeMap<u16, (u16, u16)>,
    }
    impl Glyphs {
        pub(super) fn read(doc: &Document, page: ObjectId, name: &[u8]) -> Option<ObjectId> {
            let mut node = doc.get_dictionary(page).ok()?;
            for _ in 0..16 {
                if let Ok(resources) = node.get_deref(b"Resources", doc) {
                    let fonts = resources
                        .as_dict()
                        .ok()?
                        .get_deref(b"Font", doc)
                        .ok()?
                        .as_dict()
                        .ok()?;
                    let font = fonts.get_deref(name, doc).ok()?.as_dict().ok()?;
                    if !matches!(
                        font.get(b"Encoding").and_then(Object::as_name),
                        Ok(b"Identity-H" | b"Identity-V")
                    ) {
                        return None;
                    }
                    return font.get(b"ToUnicode").ok()?.as_reference().ok();
                }
                node = node.get_deref(b"Parent", doc).ok()?.as_dict().ok()?;
            }
            None
        }
        pub(super) fn parse(bytes: &[u8]) -> Self {
            let mut glyphs = Self::default();
            let mut fields = 0;
            for line in String::from_utf8_lossy(bytes).lines() {
                if line.contains("beginbfchar") {
                    fields = 2;
                } else if line.contains("beginbfrange") {
                    fields = 3;
                } else if line.contains("endbf") {
                    fields = 0;
                } else if fields > 0 && !line.contains('[') {
                    let mut codes = line
                        .split(['<', '>'])
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| u16::from_str_radix(s, 16));
                    let Some(Ok(first)) = codes.next() else {
                        continue;
                    };
                    let last = if fields == 3 {
                        let Some(Ok(last)) = codes.next() else {
                            continue;
                        };
                        last
                    } else {
                        first
                    };
                    if let Some(Ok(base)) = codes.next() {
                        glyphs.ranges.insert(first, (last, base));
                    }
                }
            }
            glyphs
        }
        pub(super) fn append(&self, bytes: &[u8], out: &mut String) {
            let codes = bytes.chunks_exact(2).map(|p| {
                let code = u16::from_be_bytes([p[0], p[1]]);
                self.ranges
                    .range(..=code)
                    .next_back()
                    .and_then(|(&first, &(last, base))| {
                        if code <= last {
                            base.checked_add(code - first)
                        } else {
                            None
                        }
                    })
                    .unwrap_or(0xfffd)
            });
            out.extend(char::decode_utf16(codes).map(|c| c.unwrap_or(char::REPLACEMENT_CHARACTER)));
        }
    }
    pub(super) fn load(data: &[u8], left: &mut u64, parser: &mut Parser) -> Out<Document> {
        check(data.starts_with(b"%PDF-"))?;
        let start = data
            .windows(9)
            .rposition(|w| w == b"startxref")
            .ok_or(WARNING)?;
        let mut off = number(
            data[start + 9..]
                .split(u8::is_ascii_whitespace)
                .find(|w| !w.is_empty())
                .ok_or(WARNING)?,
        )?;
        let mut end = start;
        let mut index = Index::default();
        let mut doc = Document::new();
        for revision in 0..64 {
            let section = data.get(off..end).ok_or(WARNING)?;
            let trailer = if section.starts_with(b"xref") {
                index.classic(section, parser)?
            } else {
                index.stream(section, left, parser)?
            };
            if trailer.has(b"Encrypt") {
                return Err(ENCRYPTED.into());
            }
            if !doc.trailer.has(b"Root") {
                if let Ok(root) = trailer.get(b"Root") {
                    doc.trailer.set("Root", safe(root.as_reference())?);
                }
            }
            if let Ok(hybrid) = trailer.get(b"XRefStm") {
                index.stream(
                    data.get(integer(hybrid)?..off).ok_or(WARNING)?,
                    left,
                    parser,
                )?;
            }
            let Ok(prev) = trailer.get(b"Prev") else {
                break;
            };
            end = off;
            off = integer(prev)?;
            check(off < end && revision < 63)?;
        }
        let mut offsets = BTreeMap::new();
        for (&id, &(kind, pos, generation)) in &index.rows {
            if kind == 1 {
                check(
                    pos < start
                        && offsets
                            .insert(pos, (id as u32, safe(generation.try_into())?))
                            .is_none(),
                )?;
            }
        }
        let mut objects = offsets.len();
        check(objects <= 15000)?;
        // Resolve only simple scalar lengths in their own xref spans, in either
        // order. No recursive references, overlapping reads or endstream search.
        let scalar = safe(regex::bytes::Regex::new(
            r"^\s*(\d+)\s+(\d+)\s+obj\s+\+?(\d+)\s+endobj\b",
        ))?;
        let mut end = start;
        for (&pos, &id) in offsets.iter().rev() {
            if let Some(c) = scalar.captures(&data[pos..end.min(pos + 128)]) {
                check(number(&c[1])? == id.0 as usize && number(&c[2])? == id.1 as usize)?;
                parser.lengths.insert(id, number(&c[3])?);
            }
            end = pos;
        }
        let mut end = start;
        for (pos, id) in offsets.into_iter().rev() {
            let body = &data[pos..end];
            end = pos;
            let obj = parser.object(body, id)?;
            if let Ok(stream) = obj.as_stream() {
                let d = &stream.dict;
                if d.has_type(b"ObjStm") {
                    unpack(
                        &mut doc,
                        &index,
                        id.0 as usize,
                        stream,
                        left,
                        &mut objects,
                        parser,
                    )?;
                    continue;
                }
                if d.has_type(b"EmbeddedFile")
                    || d.has_type(b"XRef")
                    || d.has(b"Length1")
                    || d.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| {
                        matches!(n, b"Image" | b"Type1C" | b"CIDFontType0C" | b"OpenType")
                    })
                {
                    continue;
                }
            }
            doc.objects.insert(id, obj);
        }
        Ok(doc)
    }
}

fn pdf(path: &Path) -> Out<(String, bool)> {
    let data = bounded(open(path, 10 * M)?, 10 * M)?;
    let mut left = 4 * M;
    let mut parser = pdf_objects::Parser::default();
    let mut doc = pdf_objects::load(&data, &mut left, &mut parser)?;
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
    let mut out = String::new();
    use pdf_objects::Glyphs;
    let mut maps = HashMap::new();
    for page in pages.iter().take(40) {
        let mut font = None;
        for id in doc.get_page_contents(*page) {
            let s = safe(safe(doc.get_object(id))?.as_stream())?;
            let bytes = pdf_objects::decode(s, &mut left)?;
            // Never use get_page_content/extract_text: they decompress referenced streams without a budget.
            check(
                !bytes
                    .windows(3)
                    .any(|w| w.starts_with(b"BI") && (w[2].is_ascii_whitespace() || w[2] == b'/')),
            )?;
            parser.syntax(&bytes, false)?;
            let content = safe(lopdf::content::Content::decode(&bytes))?;
            for op in content.operations {
                if out.len() > 240_000 {
                    return Ok((out, true));
                }
                match op.operator.as_str() {
                    "Tf" => {
                        font = op
                            .operands
                            .first()
                            .and_then(|v| v.as_name().ok())
                            .and_then(|n| Glyphs::read(&doc, *page, n));
                        if let Some(id) = font {
                            if let std::collections::hash_map::Entry::Vacant(entry) = maps.entry(id)
                            {
                                let stream = safe(safe(doc.get_object(id))?.as_stream())?;
                                entry.insert(Glyphs::parse(&pdf_objects::decode(
                                    stream, &mut left,
                                )?));
                            }
                        }
                    }
                    "Tj" | "TJ" | "'" | "\"" => {
                        for value in op.operands {
                            for item in value
                                .as_array()
                                .map(Vec::as_slice)
                                .unwrap_or(std::slice::from_ref(&value))
                            {
                                if let Ok(s) = item.as_str() {
                                    if let Some(map) = font.and_then(|id| maps.get(&id)) {
                                        map.append(s, &mut out);
                                    } else if s.starts_with(&[254, 255]) {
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
// Pin the object through the read, but not between user actions: external edits remain possible.
// The identifier never enters Source.meta (the public IPC payload).
pub(crate) fn source_identity(path: &Path) -> Out<(File, String)> {
    check(regular(path) && safe(path.canonicalize())? == path)?;
    #[cfg(windows)]
    {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
            FILE_READ_DATA, FILE_SHARE_READ, FILE_SHARE_WRITE,
        };
        // Attribute-only opens do not participate in Windows share checks. FILE_READ_DATA
        // (FILE_LIST_DIRECTORY for folders) makes the omission of FILE_SHARE_DELETE effective.
        let file = safe(
            File::options()
                .access_mode(FILE_READ_ATTRIBUTES | FILE_READ_DATA)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .open(path),
        )?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: file owns the live handle; info is writable for the duration of the call.
        check(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } != 0)?;
        check(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT == 0)?;
        let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
        let birth = (u64::from(info.ftCreationTime.dwHighDateTime) << 32)
            | u64::from(info.ftCreationTime.dwLowDateTime);
        check(index != 0)?;
        Ok((
            file,
            format!("win:{}:{index}:{birth}", info.dwVolumeSerialNumber),
        ))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let file = safe(File::open(path))?;
        let meta = safe(file.metadata())?;
        let birth = meta
            .created()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or_default();
        Ok((file, format!("unix:{}:{}:{birth}", meta.dev(), meta.ino())))
    }
}

#[derive(Default)]
pub(crate) struct Source {
    meta: Value,
    path: Option<PathBuf>,
    identity: Option<String>,
    _guard: Option<File>,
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
    fn bind_path(&self, row: &mut Value) {
        if let Some(path) = &self.path {
            row["source_path"] = json!(path);
            row["source_identity"] = json!(self.identity);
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
        use image::{imageops::FilterType, ImageFormat, ImageReader};
        if bytes.len() > 20 * M as usize {
            return Err(IMAGE_LIMIT.into());
        }
        let reader = safe(ImageReader::new(Cursor::new(bytes)).with_guessed_format())?;
        let format = reader.format().ok_or(WARNING)?;
        if format == ImageFormat::Gif {
            check_gif_frame(bytes)?;
        }
        let (w, h) = safe(reader.into_dimensions())?;
        if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 25_000_000 {
            return Err("图片尺寸过大或无法识别".into());
        }
        let mut img = safe(image::load_from_memory_with_format(bytes, format))?;
        let (short, long) = (w.min(h), w.max(h));
        if long > 1600 && long * 5 >= short * 11 {
            if short > 1400 {
                let scaled = |n| (1400 * n + short / 2) / short;
                img = img.resize_exact(scaled(w), scaled(h), FilterType::Lanczos3);
            }
            let length = img.width().max(img.height());
            let mut urls = Vec::new();
            let mut end = 0;
            for start in [0, 1280, 2560, 3840] {
                end = (start + 1400).min(length);
                let part = if h > w {
                    img.crop_imm(0, start, img.width(), end - start)
                } else {
                    img.crop_imm(start, 0, end - start, img.height())
                };
                urls.push(encode_image(&part, 1536 * K as usize)?);
                if end == length {
                    break;
                }
            }
            s.meta["summary"] = json!(format!("长图已自动切为 {} 段高清发送", urls.len()));
            s.meta["image_data_url"] = json!(urls[0]);
            s.meta["image_data_urls"] = json!(urls);
            s.meta["truncated"] = json!(end < length);
            if end < length {
                s.meta["parse_warning"] = json!(
                    "这张长图较长，已自动截取前 4 段高清发送，后面部分如重要可补充截图或文字"
                );
            }
        } else {
            let limit = 2 * M as usize;
            let url = if long <= 2048
                && bytes.len() <= limit
                && matches!(
                    format,
                    ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP
                ) {
                image_url(format.to_mime_type().trim_start_matches("image/"), bytes)
            } else {
                if long > 2048 {
                    img = img.resize(2048, 2048, FilterType::Lanczos3);
                }
                encode_image(&img, limit)?
            };
            s.meta["image_data_url"] = json!(url);
            s.meta["summary"] = json!("图片");
        }
        s.image = bytes.to_vec();
        s.meta["mime"] = json!(format.to_mime_type());
        s.meta["byte_size"] = json!(s.image.len());
        Ok(s)
    }
    fn parse(path: &Path) -> Out<Self> {
        let name = path.file_name().and_then(|s| s.to_str()).ok_or(WARNING)?;
        check(allowed(name) && regular(path))?;
        let path = safe(path.canonicalize())?;
        let (_guard, identity) = source_identity(&path)?;
        let mut s = Self::new(name, "file");
        s.identity = Some(identity);
        if path.is_dir() {
            s.meta["kind"] = json!("folder");
        } else {
            s.meta["byte_size"] = json!(safe(path.metadata())?.len());
            match ext(&path).as_str() {
                "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" => {
                    return Self::image(name, &bounded(open(&path, 20 * M)?, 20 * M)?)
                }
                "zip" => s.meta["kind"] = json!("archive"),
                "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" => {
                    return Err(
                        "暂仅支持 .zip 压缩包，其他压缩格式请先解压后直接「添加文件夹」".into(),
                    )
                }
                "docx" | "xlsx" | "pptx" | "odt" => s.set_text(&office(&path)?, false, 60000),
                "pdf" => match pdf(&path) {
                    Err(e) if e == ENCRYPTED || e == PDF_LIMIT => return Err(e),
                    Ok((body, truncated)) if !body.trim().is_empty() => {
                        s.set_text(&body, truncated, 60000)
                    }
                    result => {
                        s.meta["parse_warning"] = if result.is_ok() {
                            json!("未提取到可选文字，可能是扫描版 PDF，请截图或粘贴关键页")
                        } else {
                            json!("PDF 结构异常或正文超过安全读取限制，请截图或粘贴关键页")
                        };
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
            let listing = s.entries("", 4)?;
            s.meta["truncated"] = json!(listing.truncated);
            let n = listing.entries.len();
            s.meta["entry_count"] = json!(n);
            s.meta["summary"] = json!(format!("{n} 项资料"));
        }
        Ok(s)
    }
    fn entries(&self, sub: &str, depth: usize) -> Out<Listing> {
        check(sub.is_empty() || valid_path(sub))?;
        if let Some(path) = &self.path {
            check(regular(path) && safe(path.canonicalize())? == *path)?;
        }
        match self.meta["kind"].as_str() {
            Some("archive") => zip_names(self.path.as_ref().ok_or(MISSING)?),
            Some("folder") => folder(self.path.as_ref().ok_or(MISSING)?, sub, depth),
            _ => Ok(Listing::default()),
        }
    }
    fn read(
        &self,
        app: &AppHandle,
        id: &str,
        sub: &str,
        zip: Option<&mut Archive>,
        left: &mut u64,
    ) -> Out<(String, bool)> {
        if sub.is_empty() {
            return Ok((self.body.clone(), self.meta["truncated"] == true));
        }
        check(virtual_file(sub))?;
        let root = self.path.as_ref().ok_or(MISSING)?;
        if self.meta["kind"] == "archive" {
            check(regular(root) && safe(root.canonicalize())? == *root)?;
            let registry = app.state::<ContextRegistry>();
            let budget = safe(registry.budgets.lock())?
                .entry(id.to_owned())
                .or_default()
                .clone();
            let mut z = safe(budget.lock())?;
            if let Some(row) = z.cache.get(sub) {
                return Ok(row.clone());
            }
            let mut opened;
            let zip = match zip {
                Some(z) => z,
                None => {
                    opened = archive(root, false)?.0;
                    &mut opened
                }
            };
            let row = zip_text(zip, sub, &mut z.used)?;
            z.cache.insert(sub.to_owned(), row.clone());
            return Ok(row);
        }
        check(self.meta["kind"] == "folder")?;
        let p = child(root, sub)?;
        let (text, truncated) = code_budget(&p, left)?;
        Ok((redact(&text), truncated))
    }
}

fn resolve(app: &AppHandle, id: &str) -> Out<Arc<Source>> {
    let db = app.state::<Db>();
    let (row, guard) = {
        let c = safe(db.0.lock())?;
        let row = safe(db::material(&c, id))?;
        let guard = match &row {
            Some(meta) if !matches!(meta["kind"].as_str(), Some("note" | "image")) => {
                Some(safe(db::source_guard(&c, meta))?.ok_or(MISSING)?)
            }
            _ => None,
        };
        (row, guard)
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
                check(rel == managed(id, meta["mime"].as_str())?)?;
                let path = safe(app.path().app_data_dir())?.join(rel);
                Source::image("图片", &bounded(open(&path, 20 * M)?, 20 * M)?)?
            }
            _ => {
                let path = Path::new(meta["source_path"].as_str().ok_or(MISSING)?);
                if matches!(meta["kind"].as_str(), Some("folder" | "archive")) {
                    return Ok(Arc::new(Source {
                        path: Some(path.to_owned()),
                        _guard: guard,
                        meta,
                        ..Default::default()
                    }));
                }
                let s = Source::parse(path)?;
                check(
                    s.meta["kind"] == meta["kind"]
                        && s.identity.as_deref() == meta["source_identity"].as_str(),
                )?;
                drop(guard);
                s
            }
        }));
    }
    resolve_temporary(&app.state::<ContextRegistry>(), id)
}

fn resolve_temporary(registry: &ContextRegistry, id: &str) -> Out<Arc<Source>> {
    let source = safe(registry.sources.lock())?
        .get(id)
        .cloned()
        .ok_or(MISSING)?;
    if !matches!(source.meta["kind"].as_str(), Some("folder" | "archive")) {
        return Ok(source);
    }
    // Only the per-operation view owns a handle. Never pin a directory or ZIP between reads.
    let verified = source
        .path
        .as_deref()
        .and_then(|path| source_identity(path).ok())
        .filter(|(_, identity)| source.identity.as_ref() == Some(identity));
    let Some((guard, _)) = verified else {
        forget_source(registry, id);
        return Err(MISSING.into());
    };
    Ok(Arc::new(Source {
        meta: source.meta.clone(),
        path: source.path.clone(),
        _guard: Some(guard),
        ..Default::default()
    }))
}

fn managed(id: &str, mime: Option<&str>) -> Out<String> {
    check(Uuid::parse_str(id).is_ok())?;
    let ext = match mime {
        Some("image/png") => "png",
        Some("image/webp") => "webp",
        Some("image/gif") => "gif",
        Some("image/bmp") => "bmp",
        _ => "jpg",
    };
    Ok(format!("materials/{id}.{ext}"))
}

fn forget(app: &AppHandle, id: &str) {
    forget_source(&app.state::<ContextRegistry>(), id);
}
fn forget_source(registry: &ContextRegistry, id: &str) {
    if let Ok(mut map) = registry.sources.lock() {
        map.remove(id);
    }
    if let Ok(mut map) = registry.budgets.lock() {
        map.remove(id);
    };
}
fn restore_library_metadata(row: &mut Value, previous: &Value) {
    for key in [
        "user_note",
        "linked_goal_id",
        "linked_task_ids",
        "created_at",
    ] {
        if let Some(value) = previous.get(key) {
            row[key] = value.clone();
        }
    }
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
            restore_library_metadata(&mut row, previous);
        }
        s.bind_path(&mut row);
        if !s.image.is_empty() {
            let rel = managed(id, row["mime"].as_str())?;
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
    for key in ["name", "user_note", "linked_goal_id", "linked_task_ids"] {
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
    if let Some(previous) = old {
        if previous["managed_rel_path"].is_string()
            && previous["managed_rel_path"] != row["managed_rel_path"]
        {
            let _ = fs::remove_file(
                safe(app.path().app_data_dir())?.join(managed(id, previous["mime"].as_str())?),
            );
        }
    }
    forget(app, id);
    Ok(())
}
pub(crate) fn delete(app: &AppHandle, id: &str) -> Out<()> {
    let db = app.state::<Db>();
    let mut image = None;
    db.write(|c| {
        let row = db::material(c, id)?.ok_or(rusqlite::Error::InvalidQuery)?;
        if row["managed_rel_path"].is_string() {
            image = Some(row);
        }
        c.execute("DELETE FROM material_library WHERE id=?", [id])?;
        Ok(())
    })?;
    forget(app, id);
    if let Some(row) = image {
        let path = safe(app.path().app_data_dir())?.join(managed(id, row["mime"].as_str())?);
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
            .prepare("SELECT id, mime FROM material_library WHERE managed_rel_path IS NOT NULL")?
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        action(c)
    })?;
    let registry = app.state::<ContextRegistry>();
    safe(registry.sources.lock())?.clear();
    safe(registry.budgets.lock())?.clear();
    let dir = safe(app.path().app_data_dir())?;
    for (id, mime) in images {
        if let Ok(rel) = managed(&id, mime.as_deref()) {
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
    blocking(move || {
        Ok(resolve(&app, &id)?
            .entries(&subpath, max_depth.min(4))?
            .page(&subpath, max_depth))
    })
    .await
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
        let (body, truncated) = s.read(&app, &id, sub, None, &mut (64 * K))?;
        let text = excerpt(&body, start_offset, max_chars.min(3500));
        let more = body.chars().count() > start_offset.saturating_add(max_chars.min(3500));
        let mut result = json!({"text":text,"truncated":truncated||more});
        if let Some(path) = subpath {
            result["subpath"] = json!(path)
        }
        for key in ["image_data_url", "image_data_urls", "parse_warning"] {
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
        let mut zip = None;
        let mut entries = if s.meta["kind"] == "archive" {
            let path = s.path.as_ref().ok_or(MISSING)?;
            check(safe(path.canonicalize())? == *path)?;
            let (z, _) = archive(path, false)?;
            let names = z
                .file_names()
                .filter(|p| virtual_file(p))
                .map(str::to_owned)
                .collect();
            zip = Some(z);
            names
        } else {
            s.entries("", 12)?.entries
        };
        if !s.body.is_empty() {
            entries.push(String::new())
        }
        let mut left = M;
        let mut hits = vec![];
        for path in entries.into_iter().take(300) {
            if hits.len() >= max_hits.min(20) {
                break;
            }
            let Ok((text, _)) = s.read(&app, &id, &path, zip.as_mut(), &mut left) else {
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
