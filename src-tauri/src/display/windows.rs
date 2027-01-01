use super::HdrFormat;
use windows::{
    core::Interface,
    Win32::{
        Foundation::HWND,
        Graphics::{
            Dxgi::{
                Common::DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020, CreateDXGIFactory1,
                IDXGIAdapter1, IDXGIFactory1, IDXGIOutput6, DXGI_OUTPUT_DESC1,
            },
            Gdi::{MonitorFromWindow, HMONITOR, MONITOR_DEFAULTTONEAREST},
        },
    },
};

fn output_formats(output: &DXGI_OUTPUT_DESC1) -> Vec<HdrFormat> {
    if output.ColorSpace == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020 {
        vec![HdrFormat::Hdr10, HdrFormat::Hlg, HdrFormat::DolbyVision]
    } else {
        Vec::new()
    }
}

fn inspect(adapter: IDXGIAdapter1, monitor: HMONITOR) -> Option<Vec<HdrFormat>> {
    for index in 0.. {
        let output = unsafe { adapter.EnumOutputs(index) }.ok()?;
        let Ok(output) = output.cast::<IDXGIOutput6>() else {
            continue;
        };
        let Ok(desc) = (unsafe { output.GetDesc1() }) else {
            continue;
        };
        if desc.Monitor == monitor && desc.AttachedToDesktop.as_bool() {
            return Some(output_formats(&desc));
        }
    }
    None
}

pub(super) fn formats(window: &tauri::WebviewWindow) -> Option<Vec<HdrFormat>> {
    let hwnd = HWND(window.hwnd().ok()?.0);
    let monitor = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1() }.ok()?;
    for index in 0.. {
        let adapter = unsafe { factory.EnumAdapters1(index) }.ok()?;
        if let Some(formats) = inspect(adapter, monitor) {
            return Some(formats);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ten_bit_desktops_require_active_pq_output() {
        let mut output = DXGI_OUTPUT_DESC1 {
            BitsPerColor: 10,
            ..Default::default()
        };
        assert!(output_formats(&output).is_empty());
        output.ColorSpace = DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020;
        assert!(output_formats(&output).contains(&HdrFormat::Hdr10));
    }
}
