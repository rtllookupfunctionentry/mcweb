// WebView2Loader.dll, built into the .exe so the app stays one file.
// The GNU build of the WebView2 bindings imports these five functions from the DLL at
// startup; defining those functions here makes the link use these instead,
// which load Microsoft's redistributable loader from a copy written next to the app's
// settings the first time it's needed.
use std::ffi::c_void;
use std::sync::OnceLock;
use windows::Win32::Foundation::HMODULE;
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::core::{HSTRING, PCSTR};

const DLL: &[u8] = include_bytes!("../vendor/WebView2Loader.dll");
const E_FAIL: i32 = 0x8000_4005u32 as i32;

fn lib() -> Option<HMODULE> {
    static LIB: OnceLock<Option<usize>> = OnceLock::new();
    LIB.get_or_init(|| {
        let dir = crate::app_dir(true);
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join(format!("WebView2Loader-{}.dll", DLL.len()));
        if std::fs::metadata(&path).map(|m| m.len() as usize != DLL.len()).unwrap_or(true) {
            let tmp = path.with_extension("tmp");
            std::fs::write(&tmp, DLL).ok()?;
            let _ = std::fs::rename(&tmp, &path);
        }
        unsafe { LoadLibraryW(&HSTRING::from(path.as_os_str())).ok().map(|h| h.0 as usize) }
    }).map(|h| HMODULE(h as _))
}
fn func(name: &'static [u8]) -> Option<usize> {
    unsafe { GetProcAddress(lib()?, PCSTR(name.as_ptr())).map(|f| f as usize) }
}

macro_rules! forward {
    ($imp:ident, $lit:literal, ($($a:ident: $t:ty),*)) => {
        #[unsafe(no_mangle)]
        pub unsafe extern "system" fn $imp($($a: $t),*) -> i32 {
            static F: OnceLock<Option<usize>> = OnceLock::new();
            match F.get_or_init(|| func(concat!($lit, "\0").as_bytes())) {
                Some(f) => unsafe { std::mem::transmute::<usize, unsafe extern "system" fn($($t),*) -> i32>(*f)($($a),*) },
                None => E_FAIL,
            }
        }
    };
}
type P = *mut c_void;
forward!(CreateCoreWebView2EnvironmentWithOptions, "CreateCoreWebView2EnvironmentWithOptions", (a: P, b: P, c: P, d: P));
forward!(CreateCoreWebView2Environment, "CreateCoreWebView2Environment", (a: P));
forward!(GetAvailableCoreWebView2BrowserVersionString, "GetAvailableCoreWebView2BrowserVersionString", (a: P, b: P));
forward!(GetAvailableCoreWebView2BrowserVersionStringWithOptions, "GetAvailableCoreWebView2BrowserVersionStringWithOptions", (a: P, b: P, c: P));
forward!(CompareBrowserVersions, "CompareBrowserVersions", (a: P, b: P, c: P));
