// Gives the .exe the launcher icon (Explorer, taskbar) and its name and version.
fn main() {
    println!("cargo:rerun-if-changed=icon.svg");
    let svg = std::fs::read("icon.svg").expect("icon.svg");
    let tree = resvg::usvg::Tree::from_data(&svg, &resvg::usvg::Options::default()).expect("icon");
    let mut dir = ico::IconDir::new(ico::ResourceType::Icon);
    for size in [16u32, 24, 32, 48, 64, 128, 256] {
        let mut pix = resvg::tiny_skia::Pixmap::new(size, size).unwrap();
        let s = size as f32 / tree.size().width().max(tree.size().height());
        resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(s, s), &mut pix.as_mut());
        let mut data = pix.take();
        for px in data.chunks_exact_mut(4) {
            let a = px[3] as u32;
            if a > 0 && a < 255 { for c in &mut px[..3] { *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8; } }
        }
        dir.add_entry(ico::IconDirEntry::encode(&ico::IconImage::from_rgba_data(size, size, data)).unwrap());
    }
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("app.ico");
    dir.write(std::fs::File::create(&out).unwrap()).unwrap();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut res = winresource::WindowsResource::new();
        res.set_icon(out.to_str().unwrap());
        res.set("ProductName", "Launcher Streaming");
        res.set("FileDescription", "Launcher Streaming");
        // (needs the Windows SDK resource compiler; without it the .exe just has no icon in Explorer)
        if let Err(e) = res.compile() { println!("cargo:warning=no exe icon: {e}"); }
    }
}
