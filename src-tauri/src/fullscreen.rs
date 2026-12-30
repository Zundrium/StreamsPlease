use std::sync::Mutex;

use tauri::{PhysicalPosition, PhysicalSize, State, WebviewWindow};

struct Placement {
    maximized: bool,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
}

#[derive(Default)]
pub struct WindowedPlacement(Mutex<Option<Placement>>);

fn enter(window: &WebviewWindow) -> tauri::Result<Placement> {
    let maximized = window.is_maximized()?;
    if maximized {
        window.unmaximize()?;
    }
    let placement = Placement {
        maximized,
        position: window.outer_position()?,
        size: window.inner_size()?,
    };
    window.set_fullscreen(true)?;
    Ok(placement)
}

fn restore(window: &WebviewWindow, placement: &Placement) -> tauri::Result<()> {
    window.set_size(placement.size)?;
    window.set_position(placement.position)?;
    if placement.maximized {
        window.maximize()?;
    }
    Ok(())
}

#[tauri::command]
pub fn window_fullscreen(
    window: WebviewWindow,
    windowed: State<'_, WindowedPlacement>,
    value: bool,
) -> Result<(), String> {
    let mut windowed = windowed
        .0
        .lock()
        .map_err(|_| "The window state is unavailable.")?;
    change_fullscreen(&window, &mut windowed, value)
        .map_err(|error| format!("Full screen could not be changed: {error}"))
}

fn change_fullscreen(
    window: &WebviewWindow,
    windowed: &mut Option<Placement>,
    value: bool,
) -> tauri::Result<()> {
    if window.is_fullscreen()? == value {
        return Ok(());
    }
    if value {
        *windowed = Some(enter(window)?);
        return Ok(());
    }
    leave(window, windowed)
}

fn leave(window: &WebviewWindow, windowed: &mut Option<Placement>) -> tauri::Result<()> {
    window.set_fullscreen(false)?;
    if let Some(placement) = windowed.take() {
        restore(window, &placement)?;
    }
    Ok(())
}
