// Tauri 小版本：只有角色視窗、拖曳、游標互動，用來跟 Electron 版比大小與記憶體
#![windows_subsystem = "windows"]

use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const MARGIN: f64 = 8.0;
const ORB: f64 = 120.0 + MARGIN * 2.0;
// 前半是 Tauri 的預設值（自訂參數會整個蓋掉）；後半同 Electron 版：小視窗用軟體合成較省
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-gpu --in-process-gpu";

/// 拖曳中：游標到視窗左上角的距離（實體像素）
#[derive(Default)]
struct Drag(Mutex<Option<(f64, f64)>>);

fn emit(w: &WebviewWindow, ch: &str, v: Value) {
    let _ = w.eval(format!("window.__emit?.({}, {v})", json!(ch)));
}

#[tauri::command]
fn ipc(app: AppHandle, w: WebviewWindow, drag: State<Drag>, ch: String) -> Value {
    match ch.as_str() {
        "skin-files" => return json!({ "aicloud": "./skins/aicloud.js" }),
        "init" => return json!({ "settings": { "skin": "aicloud", "idleFps": 8, "busyFps": 20, "fontSize": 12, "bubbleWidth": 320, "bubbleOpacity": 94, "theme": "dark" }, "skins": [], "all": true, "sessions": [] }),
        "drag-start" => {
            if let (Ok(c), Ok(p)) = (app.cursor_position(), w.outer_position()) {
                *drag.0.lock().unwrap() = Some((c.x - p.x as f64, c.y - p.y as f64));
            }
        }
        "drag-end" | "drag-cancel" => *drag.0.lock().unwrap() = None,
        "orb-menu" => app.exit(0), // 小版本沒有選單，右鍵直接結束
        _ => {}
    }
    Value::Null
}

/// 拖曳時每 16ms 跟著游標搬視窗，平常每 50ms 把附近的游標位置送給外觀（跟 Electron 版同頻率）
fn follow_cursor(app: AppHandle, orb: WebviewWindow) {
    let mut last = Value::Null;
    loop {
        let drag = *app.state::<Drag>().0.lock().unwrap();
        std::thread::sleep(Duration::from_millis(if drag.is_some() { 16 } else { 50 }));
        let Ok(c) = app.cursor_position() else { continue };
        if let Some((dx, dy)) = drag {
            let _ = orb.set_position(PhysicalPosition::new((c.x - dx).round() as i32, (c.y - dy).round() as i32));
            continue;
        }
        let (Ok(p), Ok(s)) = (orb.outer_position(), orb.scale_factor()) else { continue };
        let (x, y) = ((c.x - p.x as f64) / s - MARGIN, (c.y - p.y as f64) / s - MARGIN);
        let v = if (x - 60.0).hypot(y - 60.0) <= 300.0 { json!({ "x": x, "y": y }) } else { Value::Null };
        if v != last {
            emit(&orb, "cursor", v.clone());
            last = v;
        }
    }
}

fn window<'a>(app: &'a tauri::App, label: &str, page: &str) -> WebviewWindowBuilder<'a, tauri::Wry, tauri::App> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .initialization_script(include_str!("api.js"))
        .additional_browser_args(BROWSER_ARGS)
        .data_directory(std::env::temp_dir().join("agents-widget-tauri"))
        .transparent(true)
        .decorations(false)
        .resizable(false)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .focused(false)
}

fn main() {
    tauri::Builder::default()
        .manage(Drag::default())
        .invoke_handler(tauri::generate_handler![ipc])
        .setup(|app| {
            let orb = window(app, "orb", "orb.html").inner_size(ORB, ORB).focusable(false).build()?;
            // 放在主螢幕右下、Electron 版預設位置的左邊，兩個可以並排比
            if let Some(m) = orb.primary_monitor()? {
                let (a, s) = (m.work_area(), m.scale_factor());
                orb.set_position(PhysicalPosition::new(
                    a.position.x + a.size.width as i32 - (ORB * 2.2 * s) as i32,
                    a.position.y + a.size.height as i32 - (ORB * s) as i32,
                ))?;
            }
            // 量記憶體用：Electron 版常駐角色＋泡泡兩頁，多開一個藏著的泡泡頁才是同條件
            if std::env::var_os("PROTO_PANEL").is_some() {
                window(app, "panel", "panel.html").inner_size(336.0, 10.0).visible(false).build()?;
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || follow_cursor(handle, orb));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("tauri failed to start");
}
