//! Per-platform tweaks: environment set before the webview starts, and window
//! fixes applied once the avatar window exists.

use std::sync::OnceLock;

#[cfg(target_os = "linux")]
pub mod hyprland;

static GPU_LABEL: OnceLock<String> = OnceLock::new();

/// Must run before Tauri/GTK initialise. `gpu` is the saved setting
/// ("integrated" | "nvidia"); the EYECANDY_GPU variable overrides it.
pub fn prepare_env(gpu: &str) {
    #[cfg(target_os = "linux")]
    linux_env(gpu);
    #[cfg(not(target_os = "linux"))]
    let _ = gpu;
}

/// Whether the NVIDIA GPU choice means anything on this machine.
pub fn nvidia_present() -> bool {
    cfg!(target_os = "linux") && std::path::Path::new("/proc/driver/nvidia").exists()
}

/// Which GPU path the webview was set up to render on. WebKit masks the real
/// WebGL renderer string ("Apple GPU"), so the renderer asks the shell instead.
pub fn gpu_label() -> String {
    GPU_LABEL.get().cloned().unwrap_or_else(|| "system default GPU".into())
}

#[cfg(target_os = "linux")]
fn linux_env(gpu: &str) {
    use std::env;
    use std::path::Path;

    // The MVP runs under X11/XWayland: native Wayland windows cannot keep themselves
    // on top or read the global cursor. Compositors such as Hyprland export
    // GDK_BACKEND=wayland,..., so X11 is forced whenever an X display exists.
    // EYECANDY_NATIVE_WAYLAND=1 opts out.
    let native_wayland = env::var_os("EYECANDY_NATIVE_WAYLAND").is_some_and(|v| v == "1");
    if !native_wayland && env::var_os("DISPLAY").is_some() {
        env::set_var("GDK_BACKEND", "x11");
    }

    // GPU choice only matters when the NVIDIA driver is loaded. Variables the user
    // already set always win.
    if !Path::new("/proc/driver/nvidia").exists()
        || env::var_os("WEBKIT_WEB_RENDER_DEVICE_FILE").is_some()
        || env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_some()
    {
        return;
    }

    // Settings "gpu" (or EYECANDY_GPU) = nvidia | integrated (default). Measured on a GTX 1650 + Vega laptop,
    // idle at 30 fps: integrated ~15% of one core; nvidia ~24% of one core plus a
    // dGPU kept awake, because WebKit can only reach NVIDIA with DMA-BUF off, which
    // copies every frame through the CPU.
    let choice = env::var("EYECANDY_GPU").unwrap_or_else(|_| gpu.to_owned());
    let want_nvidia = choice.eq_ignore_ascii_case("nvidia");
    let igpu = if want_nvidia { None } else { non_nvidia_render_node() };

    match igpu {
        // WebKitGTK's DMA-BUF renderer fails on the NVIDIA render node ("Failed to
        // create GBM buffer", blank window), so pin it to the other GPU's node.
        Some((node, driver)) => {
            env::set_var("WEBKIT_WEB_RENDER_DEVICE_FILE", &node);
            set_label(format!("integrated GPU ({driver}, {})", node.display()));
        }
        // NVIDIA: DMA-BUF off (Tauri's documented workaround) plus PRIME render
        // offload so EGL picks the NVIDIA driver on hybrid machines.
        None => {
            env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
            env::set_var("__NV_PRIME_RENDER_OFFLOAD", "1");
            env::set_var("__GLX_VENDOR_LIBRARY_NAME", "nvidia");
            let vendor = "/usr/share/glvnd/egl_vendor.d/10_nvidia.json";
            if Path::new(vendor).exists() {
                env::set_var("__EGL_VENDOR_LIBRARY_FILENAMES", vendor);
            }
            set_label("NVIDIA (PRIME offload, DMA-BUF off)".into());
        }
    }
}

#[cfg(target_os = "linux")]
fn set_label(label: String) {
    let _ = GPU_LABEL.set(label);
}

/// First DRM render node (`/dev/dri/renderD*`) whose kernel driver is not NVIDIA's,
/// with that driver's name.
#[cfg(target_os = "linux")]
fn non_nvidia_render_node() -> Option<(std::path::PathBuf, String)> {
    let mut nodes: Vec<_> = std::fs::read_dir("/sys/class/drm")
        .ok()?
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("renderD"))
        .collect();
    nodes.sort();
    nodes.into_iter().find_map(|n| {
        let driver = std::fs::read_link(format!("/sys/class/drm/{n}/device/driver")).ok()?;
        let name = driver.file_name()?.to_string_lossy().into_owned();
        (!name.starts_with("nvidia")).then(|| (format!("/dev/dri/{n}").into(), name))
    })
}
