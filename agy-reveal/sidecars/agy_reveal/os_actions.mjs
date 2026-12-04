import { execFile, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, resolve, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

function validatePathString(p) {
  if (typeof p !== 'string' || !p.trim()) {
    throw new Error('路径不能为空');
  }
  const s = p.trim();
  if (s.includes('\0') || /[\r\n]/.test(s)) {
    throw new Error('路径包含非法控制字符');
  }
  if (process.platform === 'win32' && s.includes('"')) {
    throw new Error('Windows 路径不能包含双引号');
  }
  return process.platform === 'win32' ? win32.resolve(s) : resolve(s);
}

function spawnDetached(cmd, args, options = {}) {
  return new Promise((res, rej) => {
    try {
      const child = spawn(cmd, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        ...options,
      });
      child.once('error', (err) => rej(err));
      child.unref();
      // Give spawn a brief tick to surface ENOENT errors synchronously
      setImmediate(() => res(true));
    } catch (err) {
      rej(err);
    }
  });
}

/**
 * Reveal a file or folder in the OS file manager (and select the item).
 * If the file no longer exists, falls back to opening its parent folder if that exists.
 */
export async function revealInExplorer(rawPath) {
  const target = validatePathString(rawPath);
  const exists = existsSync(target);

  if (!exists) {
    const parent = dirname(target);
    if (parent && parent !== target && existsSync(parent) && statSync(parent).isDirectory()) {
      await openDirectory(parent);
      return { ok: true, mode: 'parent_dir', target: parent, note: '原文件已不存在，已打开其所在文件夹' };
    }
    throw new Error('文件及其所在目录均不存在');
  }

  if (process.platform === 'win32') {
    // Explorer requires exact syntax: explorer.exe /select,"D:\path with spaces\file.txt"
    // Using windowsVerbatimArguments avoids libuv wrapping `/select,...` in outer quotes.
    await spawnDetached('explorer.exe', [`/select,"${target}"`], {
      windowsVerbatimArguments: true,
      windowsHide: false,
    });
    return { ok: true, mode: 'select', target };
  }

  if (process.platform === 'darwin') {
    await spawnDetached('open', ['-R', target]);
    return { ok: true, mode: 'select', target };
  }

  // Linux: prefer org.freedesktop.FileManager1.ShowItems, fallback to xdg-open parent dir
  const uri = pathToFileURL(target).href;
  try {
    await spawnDetached('dbus-send', [
      '--session',
      '--dest=org.freedesktop.FileManager1',
      '--type=method_call',
      '/org/freedesktop/FileManager1',
      'org.freedesktop.FileManager1.ShowItems',
      `array:string:${uri}`,
      'string:',
    ]);
    return { ok: true, mode: 'select', target };
  } catch {
    const dir = statSync(target).isDirectory() ? target : dirname(target);
    await spawnDetached('xdg-open', [dir]);
    return { ok: true, mode: 'parent_dir', target: dir };
  }
}

/**
 * Open the folder itself (or the file's parent folder) in the OS file manager.
 */
export async function openDirectory(rawPath) {
  const target = validatePathString(rawPath);
  let dir = target;
  if (existsSync(target)) {
    if (!statSync(target).isDirectory()) {
      dir = dirname(target);
    }
  } else {
    const parent = dirname(target);
    if (parent && existsSync(parent) && statSync(parent).isDirectory()) {
      dir = parent;
    } else {
      throw new Error('目标目录不存在');
    }
  }

  if (process.platform === 'win32') {
    await spawnDetached('explorer.exe', [`"${dir}"`], {
      windowsVerbatimArguments: true,
      windowsHide: false,
    });
    return { ok: true, mode: 'open_dir', target: dir };
  }

  if (process.platform === 'darwin') {
    await spawnDetached('open', [dir]);
    return { ok: true, mode: 'open_dir', target: dir };
  }

  await spawnDetached('xdg-open', [dir]);
  return { ok: true, mode: 'open_dir', target: dir };
}

/**
 * Open a file with the OS default application.
 */
export async function openWithDefaultApp(rawPath) {
  const target = validatePathString(rawPath);
  if (!existsSync(target)) {
    throw new Error('文件不存在，无法打开');
  }

  if (process.platform === 'win32') {
    // Pass path via environment variable to completely avoid shell quoting/injection pitfalls.
    await spawnDetached(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        'Start-Process -LiteralPath $env:AGY_REVEAL_TARGET',
      ],
      {
        env: { ...process.env, AGY_REVEAL_TARGET: target },
      },
    );
    return { ok: true, mode: 'open', target };
  }

  if (process.platform === 'darwin') {
    await spawnDetached('open', [target]);
    return { ok: true, mode: 'open', target };
  }

  await spawnDetached('xdg-open', [target]);
  return { ok: true, mode: 'open', target };
}

function execFileStdout(cmd, args, timeoutMs = 4000) {
  return new Promise((res, rej) => {
    execFile(
      cmd,
      args,
      {
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        timeout: timeoutMs,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) rej(err);
        else res(stdout || '');
      },
    );
  });
}

/**
 * Read plain text from the OS clipboard.
 */
export async function readClipboardText() {
  if (process.platform === 'win32') {
    const script =
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
      '$t = Get-Clipboard -Raw -ErrorAction SilentlyContinue; ' +
      'if ($null -ne $t) { [Console]::Out.Write($t) }';
    return execFileStdout('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      script,
    ]);
  }

  if (process.platform === 'darwin') {
    return execFileStdout('pbpaste', []);
  }

  // Linux: try wl-paste, xclip, xsel in order
  for (const [cmd, args] of [
    ['wl-paste', ['--no-newline']],
    ['xclip', ['-selection', 'clipboard', '-o']],
    ['xsel', ['--clipboard', '--output']],
  ]) {
    try {
      return await execFileStdout(cmd, args, 2000);
    } catch {}
  }
  throw new Error('未找到可用的剪贴板工具（wl-paste / xclip / xsel）');
}
