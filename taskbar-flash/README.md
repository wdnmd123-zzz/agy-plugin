# Taskbar Flash

Antigravity global plugin for Windows.

When an Antigravity agent task completes (`Stop` hook) while the Antigravity window is in the background or minimized, this plugin calls the Win32 `FlashWindowEx` API (`FLASHW_TRAY | FLASHW_TIMERNOFG`) to flash the Antigravity taskbar icon orange until you switch back to the window.

## Behavior

- **Background / minimized**: Taskbar icon flashes orange and stays highlighted until focused.
- **Foreground**: Skips flashing when Antigravity is already the active window.
- **Smart filtering**: Skips flashing when `terminationReason` is `USER_CANCELED`, when background tasks are still running (`fullyIdle: false`), or when an internal subagent finishes before the main task completes.

## Rebuild

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /target:exe /out:flash-taskbar.exe flash-taskbar.cs
```

## Manual Test

Run in PowerShell to test flashing even when focused:

```powershell
.\flash-taskbar.exe --force
```
