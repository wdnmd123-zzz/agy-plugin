import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const INSTALL_HINT = {
  windowsPowershell: 'irm https://antigravity.google/cli/install.ps1 | iex',
  macLinux: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  defaultWindowsPath: '%LOCALAPPDATA%\\agy\\bin\\agy.exe',
};

const SWITCH_TIMEOUT_MS = 5 * 60 * 1000;
const STALE_SWITCH_MS = 10 * 60 * 1000;
const ACTIVE_SWITCH_STATUSES = ['logging_out', 'awaiting_login', 'refreshing_usage'];

function runExec(cmd, args, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof error.code === 'number'
            ? error.code
            : error
              ? null
              : 0;
        resolve({
          ok: !error,
          code,
          killed: Boolean(error?.killed),
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          errorMessage: error ? error.message : '',
        });
      }
    );
  });
}

function isExistingFile(filePath) {
  try {
    return Boolean(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export async function resolveAgyBinary() {
  const checkedPaths = [];
  const envBin = (process.env.AGY_BIN || '').trim();
  if (envBin) {
    checkedPaths.push(envBin);
    if (isExistingFile(envBin)) {
      return { installed: true, path: path.resolve(envBin), checkedPaths, installHint: INSTALL_HINT };
    }
  }

  const locateCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const located = await runExec(locateCmd, ['agy'], { timeoutMs: 5000 });
  if (located.ok && located.stdout.trim()) {
    const candidates = located.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const candidate of candidates) {
      checkedPaths.push(candidate);
      if (isExistingFile(candidate)) {
        return { installed: true, path: candidate, checkedPaths, installHint: INSTALL_HINT };
      }
    }
  } else {
    checkedPaths.push('PATH:agy');
  }

  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const commonCandidates =
    process.platform === 'win32'
      ? [
          path.join(localAppData, 'agy', 'bin', 'agy.exe'),
          path.join(home, '.local', 'bin', 'agy.exe'),
          path.join(home, '.local', 'bin', 'agy'),
        ]
      : [
          path.join(home, '.local', 'bin', 'agy'),
          '/usr/local/bin/agy',
          '/opt/homebrew/bin/agy',
        ];

  for (const candidate of commonCandidates) {
    checkedPaths.push(candidate);
    if (isExistingFile(candidate)) {
      return { installed: true, path: candidate, checkedPaths, installHint: INSTALL_HINT };
    }
  }

  return {
    installed: false,
    path: null,
    checkedPaths,
    installHint: INSTALL_HINT,
  };
}

export async function getCliInfo(binPath) {
  if (!binPath) {
    return {
      installed: false,
      path: null,
      version: null,
      installHint: INSTALL_HINT,
    };
  }
  const res = await runExec(binPath, ['--version'], { timeoutMs: 8000 });
  const raw = (res.stdout || res.stderr || '').trim().split(/\r?\n/)[0] || '';
  return {
    installed: true,
    path: binPath,
    version: raw || 'unknown',
    error: res.ok ? null : res.errorMessage || '无法读取 CLI 版本',
    installHint: INSTALL_HINT,
  };
}

export async function checkLoginStatus(binPath) {
  if (!binPath) {
    return { checked: false, signedIn: null, accountHint: '', detail: 'CLI 未安装' };
  }
  const res = await runExec(binPath, ['login', '--status'], { timeoutMs: 10000 });
  const combined = `${res.stdout}\n${res.stderr}`.trim();
  const emailMatch = combined.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const signedIn = res.code === 0 ? true : res.code === 1 ? false : null;

  return {
    checked: true,
    signedIn,
    accountHint: emailMatch ? emailMatch[0] : '',
    detail: combined.slice(0, 240) || (signedIn === true ? '已登录' : signedIn === false ? '未登录' : '状态未知'),
  };
}

function toIsoStringOrNull(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function toRemainingPercent(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;

  const fraction =
    typeof bucket.remaining_fraction === 'number'
      ? bucket.remaining_fraction
      : typeof bucket.remainingFraction === 'number'
        ? bucket.remainingFraction
        : null;
  if (fraction !== null && Number.isFinite(fraction)) {
    return Math.max(0, Math.min(100, Math.round(fraction * 100)));
  }

  const percent =
    typeof bucket.remaining_percent === 'number'
      ? bucket.remaining_percent
      : typeof bucket.remainingPercent === 'number'
        ? bucket.remainingPercent
        : null;
  if (percent !== null && Number.isFinite(percent)) {
    return Math.max(0, Math.min(100, Math.round(percent)));
  }

  if (typeof bucket.remaining === 'number' && typeof bucket.limit === 'number' && bucket.limit > 0) {
    return Math.max(0, Math.min(100, Math.round((bucket.remaining / bucket.limit) * 100)));
  }

  return null;
}

function formatBucketLabel(bucket, index) {
  const raw =
    (typeof bucket.label === 'string' && bucket.label.trim()) ||
    (typeof bucket.name === 'string' && bucket.name.trim()) ||
    (typeof bucket.window === 'string' && bucket.window.trim()) ||
    (typeof bucket.id === 'string' && bucket.id.trim()) ||
    `bucket-${index + 1}`;

  const lower = raw.toLowerCase();
  if (lower.includes('5h') || lower.includes('5-hour') || lower.includes('five')) {
    return '5 小时窗口';
  }
  if (lower.includes('week') || lower.includes('7d') || lower.includes('7-day')) {
    return '周配额窗口';
  }
  return raw;
}

function normalizeGroups(rawGroups) {
  return rawGroups
    .filter((g) => g && typeof g === 'object')
    .map((g, gi) => {
      const id =
        (typeof g.id === 'string' && g.id.trim()) ||
        (typeof g.name === 'string' && g.name.trim()) ||
        `group-${gi + 1}`;
      const name =
        (typeof g.display_name === 'string' && g.display_name.trim()) ||
        (typeof g.name === 'string' && g.name.trim()) ||
        (typeof g.description === 'string' && g.description.trim()) ||
        id;
      const rawBuckets = Array.isArray(g.buckets)
        ? g.buckets
        : Array.isArray(g.limits)
          ? g.limits
          : [];
      const buckets = rawBuckets
        .filter((b) => b && typeof b === 'object')
        .map((b, bi) => {
          const bid =
            (typeof b.id === 'string' && b.id.trim()) ||
            (typeof b.window === 'string' && b.window.trim()) ||
            `${id}-b${bi + 1}`;
          const resetTime = toIsoStringOrNull(
            b.reset_time || b.resetTime || b.resets_at || b.resetsAt || ''
          );
          const status =
            typeof b.status === 'string' && b.status.trim()
              ? b.status.trim()
              : b.disabled
                ? 'disabled'
                : 'active';
          const remainingCount =
            typeof b.remaining === 'number' && Number.isFinite(b.remaining)
              ? b.remaining
              : null;
          const limitCount =
            typeof b.limit === 'number' && Number.isFinite(b.limit) ? b.limit : null;

          return {
            id: bid,
            label: formatBucketLabel(b, bi),
            remainingPercent: toRemainingPercent(b),
            remainingCount,
            limitCount,
            resetTime,
            status,
          };
        });

      return { id, name, buckets };
    });
}

function extractUsageDataObject(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.command?.data && typeof obj.command.data === 'object') {
    return obj.command.data;
  }
  if (obj.result?.command?.data && typeof obj.result.command.data === 'object') {
    return obj.result.command.data;
  }
  if (obj.data && typeof obj.data === 'object') {
    return obj.data;
  }
  return obj;
}

function buildResultFromUsageObj(dataObj, parseMode) {
  const groups = Array.isArray(dataObj.groups) ? normalizeGroups(dataObj.groups) : [];
  const planLabel =
    (typeof dataObj.plan === 'string' && dataObj.plan.trim()) ||
    (typeof dataObj.plan_name === 'string' && dataObj.plan_name.trim()) ||
    (typeof dataObj.tier === 'string' && dataObj.tier.trim()) ||
    (typeof dataObj.quota_type === 'string' && dataObj.quota_type.trim()) ||
    '';
  const summaryText =
    (typeof dataObj.summary === 'string' && dataObj.summary.trim()) ||
    (typeof dataObj.message === 'string' && dataObj.message.trim()) ||
    (typeof dataObj.description === 'string' && dataObj.description.trim()) ||
    '';

  if (groups.length > 0) {
    return {
      parseMode,
      planLabel,
      summaryText,
      groups,
    };
  }

  // Informational Workspace / Team / PAYG summary without bucket bars
  return {
    parseMode: 'summary',
    planLabel,
    summaryText: summaryText || JSON.stringify(dataObj).slice(0, 600),
    groups: [],
  };
}

export function parseUsageOutput(stdout = '', stderr = '') {
  const trimmed = String(stdout || '').trim();
  const fallbackText = trimmed || String(stderr || '').trim();

  if (!trimmed) {
    return {
      parseMode: 'text_fallback',
      planLabel: '',
      summaryText: fallbackText.slice(0, 800),
      groups: [],
    };
  }

  // 1. Standard JSON object
  try {
    const parsed = JSON.parse(trimmed);
    const dataObj = extractUsageDataObject(parsed);
    if (dataObj && typeof dataObj === 'object') {
      return buildResultFromUsageObj(dataObj, 'json');
    }
  } catch {
    // try NDJSON next
  }

  // 2. NDJSON / stream-json lines
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let lastSummaryCandidate = null;
  for (const line of lines) {
    if (!line.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line);
      const dataObj = extractUsageDataObject(parsed);
      if (!dataObj || typeof dataObj !== 'object') continue;
      if (Array.isArray(dataObj.groups) && dataObj.groups.length > 0) {
        return buildResultFromUsageObj(dataObj, 'stream-json');
      }
      if (dataObj.summary || dataObj.message || dataObj.plan || dataObj.plan_name) {
        lastSummaryCandidate = dataObj;
      }
    } catch {
      // skip non-JSON line
    }
  }

  if (lastSummaryCandidate) {
    return buildResultFromUsageObj(lastSummaryCandidate, 'summary');
  }

  // 3. Plain text fallback (e.g. older CLI < v1.5.22)
  return {
    parseMode: 'text_fallback',
    planLabel: '',
    summaryText: fallbackText.slice(0, 1000),
    groups: [],
  };
}

export async function fetchLiveUsage(binPath) {
  const res = await runExec(binPath, ['usage', '--json'], { timeoutMs: 20000 });
  const parsed = parseUsageOutput(res.stdout, res.stderr);
  return {
    ok: res.ok,
    code: res.code,
    error: res.ok ? null : (res.stderr || res.errorMessage || '读取用量失败').trim().slice(0, 300),
    capturedAt: new Date().toISOString(),
    ...parsed,
  };
}

function extractOfficialLoginUrl(text) {
  const match = String(text || '').match(/https:\/\/(?:accounts\.google\.com|antigravity\.google)[^\s"'<>)]+/);
  return match ? match[0] : null;
}

function escapePsSingleQuoted(value) {
  return String(value ?? '').replace(/'/g, "''");
}

function defaultSwitchState() {
  return {
    status: 'idle',
    targetSlotId: null,
    previousEmail: '',
    signedInEmail: '',
    noBrowser: false,
    pid: null,
    startedAt: null,
    finishedAt: null,
    authUrl: null,
    exitCode: null,
    usageRefreshed: false,
    message: '',
    error: null,
  };
}

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.writeFileSync(filePath, content, 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

export function buildWindowsSwitchScript({
  binPath,
  statusFile,
  noBrowser = false,
  targetLabel = '',
  targetSlotId = null,
  previousEmail = '',
}) {
  const agyEsc = escapePsSingleQuoted(binPath);
  const statusEsc = escapePsSingleQuoted(statusFile);
  const labelEsc = escapePsSingleQuoted(targetLabel || targetSlotId || '目标账号');
  const slotEsc = escapePsSingleQuoted(targetSlotId || '');
  const prevEsc = escapePsSingleQuoted(previousEmail || '');
  const loginArgLine = noBrowser ? "& $agy login --no-browser" : "& $agy login";
  const noBrowserLiteral = noBrowser ? '$true' : '$false';

  return [
    "$ErrorActionPreference = 'Continue'",
    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "$OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    `$agy = '${agyEsc}'`,
    `$statusFile = '${statusEsc}'`,
    `$targetSlotId = '${slotEsc}'`,
    `$targetLabel = '${labelEsc}'`,
    `$previousEmail = '${prevEsc}'`,
    `$noBrowser = ${noBrowserLiteral}`,
    `$startedAt = (Get-Date).ToUniversalTime().ToString('o')`,
    '',
    'function Write-SwitchStatus {',
    '  param(',
    '    [string]$Status,',
    '    [string]$Message = "",',
    '    [string]$ErrorText = "",',
    '    [string]$SignedInEmail = "",',
    '    [string]$FinishedAt = "",',
    '    $ExitCode = $null',
    '  )',
    '  $payload = [ordered]@{',
    '    status = $Status',
    '    targetSlotId = if ($targetSlotId) { $targetSlotId } else { $null }',
    '    previousEmail = $previousEmail',
    '    signedInEmail = $SignedInEmail',
    '    noBrowser = $noBrowser',
    '    pid = $PID',
    '    startedAt = $startedAt',
    '    finishedAt = if ($FinishedAt) { $FinishedAt } else { $null }',
    '    authUrl = $null',
    '    exitCode = $ExitCode',
    '    usageRefreshed = $false',
    '    message = $Message',
    '    error = if ($ErrorText) { $ErrorText } else { $null }',
    '  }',
    '  $json = $payload | ConvertTo-Json -Depth 4',
    '  $utf8NoBom = [System.Text.UTF8Encoding]::new($false)',
    '  [System.IO.File]::WriteAllText($statusFile, $json, $utf8NoBom)',
    '}',
    '',
    'Write-Host "=== Antigravity 官方账号切换（合规流程） ===" -ForegroundColor Cyan',
    'Write-Host "目标槽位: $targetLabel"',
    'if ($previousEmail) { Write-Host "当前已登出前账号: $previousEmail" }',
    'Write-Host ""',
    '',
    'try {',
    '  Write-SwitchStatus -Status "logging_out" -Message "正在独立终端执行官方 agy logout…"',
    '  Write-Host "[1/2] 正在执行官方登出 (agy logout)..." -ForegroundColor Yellow',
    '  $logoutOut = (& $agy logout 2>&1 | Out-String).Trim()',
    '  $logoutExit = $LASTEXITCODE',
    '  if ($logoutOut) { Write-Host $logoutOut }',
    '  if ($logoutExit -ne 0) {',
    '    $errMsg = if ($logoutOut) { $logoutOut.Substring(0, [Math]::Min(400, $logoutOut.Length)) } else { "agy logout 退出码: $logoutExit" }',
    '    $doneAt = (Get-Date).ToUniversalTime().ToString("o")',
    '    Write-SwitchStatus -Status "failed" -Message "官方登出未成功" -ErrorText $errMsg -FinishedAt $doneAt -ExitCode $logoutExit',
    '    Write-Host ""',
    '    Write-Host "官方登出失败，请查看上方输出。" -ForegroundColor Red',
    '    Read-Host "按回车键关闭窗口" | Out-Null',
    '    exit $logoutExit',
    '  }',
    '',
    '  Write-Host ""',
    '  if ($noBrowser) {',
    '    Write-SwitchStatus -Status "awaiting_login" -Message "请在独立终端中打开官方授权链接，并粘贴授权码完成登录…"',
    '    Write-Host "[2/2] 正在执行官方登录 (agy login --no-browser)..." -ForegroundColor Yellow',
    '    Write-Host "请复制下方显示的官方授权链接到浏览器完成登录，并将授权码粘贴回本窗口。" -ForegroundColor Cyan',
    '  } else {',
    '    Write-SwitchStatus -Status "awaiting_login" -Message "已启动独立官方登录终端，请在浏览器选择目标账号完成 Google OAuth 登录…"',
    '    Write-Host "[2/2] 正在启动官方登录 (agy login)..." -ForegroundColor Yellow',
    '    Write-Host "请在弹出的浏览器窗口中选择目标 Google 账号完成授权。" -ForegroundColor Cyan',
    '  }',
    '  Write-Host ""',
    `  ${loginArgLine}`,
    '  $loginExit = $LASTEXITCODE',
    '  if ($loginExit -ne 0) {',
    '    $doneAt = (Get-Date).ToUniversalTime().ToString("o")',
    '    Write-SwitchStatus -Status "failed" -Message "官方登录未完成或已退出" -ErrorText "agy login 退出码: $loginExit（请查看终端窗口具体提示）" -FinishedAt $doneAt -ExitCode $loginExit',
    '    Write-Host ""',
    '    Write-Host "官方登录未完成，退出码: $loginExit" -ForegroundColor Red',
    '    Read-Host "官方登录未完成，请查看上方输出后按回车关闭窗口" | Out-Null',
    '    exit $loginExit',
    '  }',
    '',
    '  $statusOut = (& $agy login --status 2>&1 | Out-String).Trim()',
    '  $emailMatch = [regex]::Match($statusOut, "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}")',
    '  $signedEmail = if ($emailMatch.Success) { $emailMatch.Value } else { "" }',
    '  $doneAt = (Get-Date).ToUniversalTime().ToString("o")',
    '  Write-SwitchStatus -Status "completed" -Message "官方登录已完成，正在同步新账号实时配额；如桌面端未自动同步，请刷新或重启桌面端。" -SignedInEmail $signedEmail -FinishedAt $doneAt -ExitCode 0',
    '  Write-Host ""',
    '  Write-Host "✅ 登录成功！请返回 Antigravity 插件面板点击「刷新当前用量」（如桌面端未自动同步，请刷新或重启桌面端）。" -ForegroundColor Green',
    '  if ($signedEmail) { Write-Host "当前登录账号: $signedEmail" -ForegroundColor Green }',
    '  Start-Sleep -Seconds 3',
    '  exit 0',
    '} catch {',
    '  $doneAt = (Get-Date).ToUniversalTime().ToString("o")',
    '  $errText = $_.Exception.Message',
    '  Write-SwitchStatus -Status "failed" -Message "官方切换脚本执行异常" -ErrorText $errText -FinishedAt $doneAt -ExitCode 1',
    '  Write-Host "脚本异常: $errText" -ForegroundColor Red',
    '  Read-Host "按回车键关闭窗口" | Out-Null',
    '  exit 1',
    '}',
    '',
  ].join('\r\n');
}

export function createSwitchController({ dataDir, onBeforeLogout, onCompleted } = {}) {
  const statusFile = dataDir ? path.join(dataDir, 'switch-status.json') : null;
  const scriptFile = dataDir ? path.join(dataDir, 'official-switch.ps1') : null;
  let activeChild = null;
  let activeTimer = null;
  let memState = defaultSwitchState();

  function writeState(nextState) {
    memState = { ...defaultSwitchState(), ...nextState };
    if (statusFile) {
      try {
        writeFileAtomic(statusFile, JSON.stringify(memState, null, 2));
      } catch {
        // ignore persistence failures
      }
    }
    return { ...memState };
  }

  function readState() {
    let state = { ...memState };
    if (statusFile && fs.existsSync(statusFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
        if (raw && typeof raw === 'object') {
          state = { ...defaultSwitchState(), ...raw };
          memState = state;
        }
      } catch {
        // keep last valid in-memory state
      }
    }

    if (ACTIVE_SWITCH_STATUSES.includes(state.status) && state.startedAt) {
      const startedMs = Date.parse(state.startedAt);
      if (Number.isFinite(startedMs) && Date.now() - startedMs > STALE_SWITCH_MS) {
        return writeState({
          ...state,
          status: 'failed',
          finishedAt: new Date().toISOString(),
          message: '官方切换流程已超时过期',
          error: '超过 10 分钟未检测到切换完成，如已手动登录请点击「刷新当前用量」。',
        });
      }
    }

    return { ...state };
  }

  function cleanupProcess() {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    activeChild = null;
  }

  function isBusy(state = readState()) {
    return ACTIVE_SWITCH_STATUSES.includes(state.status);
  }

  function getSwitchState() {
    return readState();
  }

  function reconcileWithAuth(auth) {
    if (!auth || auth.signedIn !== true) {
      return { shouldRefreshUsage: false, targetSlotId: null };
    }
    const state = readState();
    const currentEmail = String(auth.accountHint || '').trim().toLowerCase();
    const prevEmail = String(state.previousEmail || '').trim().toLowerCase();

    if (state.status === 'completed' && !state.usageRefreshed) {
      return { shouldRefreshUsage: true, targetSlotId: state.targetSlotId };
    }

    if (
      state.status === 'awaiting_login' &&
      currentEmail &&
      prevEmail &&
      currentEmail !== prevEmail
    ) {
      return { shouldRefreshUsage: true, targetSlotId: state.targetSlotId };
    }

    return { shouldRefreshUsage: false, targetSlotId: null };
  }

  function markUsageRefreshed(signedInEmail = '') {
    const state = readState();
    return writeState({
      ...state,
      status: 'completed',
      usageRefreshed: true,
      signedInEmail: signedInEmail || state.signedInEmail || '',
      finishedAt: state.finishedAt || new Date().toISOString(),
      error: null,
      message:
        '已完成官方切换并自动刷新新账号实时配额。若桌面端尚未同步，请刷新或重启桌面端或在 Settings > Account 确认。',
    });
  }

  async function startSwitch({ targetSlotId, targetLabel = '', noBrowser = false, dryRun = false }) {
    const current = readState();
    if (isBusy(current)) {
      return {
        started: false,
        reason: '已有账号切换流程正在进行中，请先在独立终端完成或点击取消。',
        switchState: current,
      };
    }

    const bin = await resolveAgyBinary();
    if (!bin.installed || !bin.path) {
      const next = writeState({
        ...defaultSwitchState(),
        status: 'failed',
        targetSlotId: targetSlotId || null,
        noBrowser: Boolean(noBrowser),
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        message: '未检测到官方 agy CLI',
        error: `请先在 PowerShell 安装官方 agy CLI：${INSTALL_HINT.windowsPowershell}`,
      });
      return {
        started: false,
        reason: next.error,
        switchState: next,
      };
    }

    // Back up current account's snapshot BEFORE clearing the shared session
    let previousEmail = '';
    if (typeof onBeforeLogout === 'function' && !dryRun) {
      try {
        const before = await onBeforeLogout(bin.path);
        if (before && typeof before.previousEmail === 'string') {
          previousEmail = before.previousEmail.trim();
        }
      } catch {
        // never block user switch if pre-logout snapshot fails
      }
    }

    const startedAt = new Date().toISOString();

    if (process.platform === 'win32' && scriptFile && statusFile) {
      const scriptContent = buildWindowsSwitchScript({
        binPath: bin.path,
        statusFile,
        noBrowser: Boolean(noBrowser),
        targetLabel,
        targetSlotId,
        previousEmail,
      });
      // Write with UTF-8 BOM so Windows PowerShell 5.1 renders Chinese cleanly
      writeFileAtomic(scriptFile, `\uFEFF${scriptContent}`);

      const next = writeState({
        ...defaultSwitchState(),
        status: 'awaiting_login',
        targetSlotId: targetSlotId || null,
        previousEmail,
        noBrowser: Boolean(noBrowser),
        startedAt,
        message: noBrowser
          ? '已弹出独立官方登录终端窗口，请复制窗口中的官方授权链接在浏览器登录，并将授权码粘贴回终端。'
          : '已弹出独立官方登录终端窗口，请先查看终端提示并在浏览器完成目标账号的 Google OAuth 登录。',
      });

      if (!dryRun) {
        try {
          const child = spawn(
            'cmd.exe',
            [
              '/c',
              'start',
              'Antigravity 官方账号切换',
              'powershell.exe',
              '-NoProfile',
              '-ExecutionPolicy',
              'Bypass',
              '-File',
              scriptFile,
            ],
            {
              detached: true,
              stdio: 'ignore',
              windowsHide: false,
            }
          );
          child.unref();
        } catch (err) {
          const failed = writeState({
            ...next,
            status: 'failed',
            finishedAt: new Date().toISOString(),
            message: '无法弹出独立官方切换终端',
            error: err instanceof Error ? err.message : String(err),
          });
          return {
            started: false,
            reason: failed.error,
            switchState: failed,
          };
        }
      }

      return {
        started: true,
        switchState: next,
      };
    }

    // Non-Windows fallback (keeps stdout/stderr snippet for diagnostics)
    let state = writeState({
      ...defaultSwitchState(),
      status: 'logging_out',
      targetSlotId: targetSlotId || null,
      previousEmail,
      noBrowser: Boolean(noBrowser),
      startedAt,
      message: '正在执行官方 agy logout 登出当前账号…',
    });

    if (dryRun) {
      return { started: true, switchState: state };
    }

    const logoutRes = await runExec(bin.path, ['logout'], { timeoutMs: 15000 });
    if (!logoutRes.ok) {
      const detail = (logoutRes.stderr || logoutRes.stdout || logoutRes.errorMessage || '').trim();
      const failed = writeState({
        ...state,
        status: 'failed',
        finishedAt: new Date().toISOString(),
        message: '官方登出未成功',
        error: detail.slice(0, 600) || 'agy logout 返回非零状态',
      });
      return { started: false, reason: failed.error, switchState: failed };
    }

    const loginArgs = noBrowser ? ['login', '--no-browser'] : ['login'];
    state = writeState({
      ...state,
      status: 'awaiting_login',
      message: noBrowser
        ? '已启动官方登录，请在浏览器打开下方官方授权链接完成登录…'
        : '已启动官方登录，请在弹出的浏览器窗口中选择目标 Google 账号完成登录…',
    });

    let outputSnippet = '';
    const child = spawn(bin.path, loginArgs, {
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeChild = child;

    const handleChunk = (chunk) => {
      const text = chunk.toString('utf8');
      if (outputSnippet.length < 1024) {
        outputSnippet = (outputSnippet + text).slice(0, 1024);
      }
      const url = extractOfficialLoginUrl(text);
      if (url && !readState().authUrl) {
        writeState({ ...readState(), authUrl: url });
      }
    };
    child.stdout?.on('data', handleChunk);
    child.stderr?.on('data', handleChunk);

    activeTimer = setTimeout(() => {
      if (activeChild === child) {
        try {
          child.kill();
        } catch {
          // ignore
        }
        cleanupProcess();
        writeState({
          ...readState(),
          status: 'failed',
          finishedAt: new Date().toISOString(),
          message: '官方登录等待超时',
          error: '超过 5 分钟未完成浏览器登录，请重试。',
        });
      }
    }, SWITCH_TIMEOUT_MS);

    child.once('error', (err) => {
      if (activeChild !== child) return;
      cleanupProcess();
      writeState({
        ...readState(),
        status: 'failed',
        finishedAt: new Date().toISOString(),
        message: '无法启动官方 agy login',
        error: err.message,
      });
    });

    child.once('close', async (code) => {
      if (activeChild !== child) return;
      cleanupProcess();
      const latest = readState();
      if (latest.status === 'cancelled') return;

      if (code !== 0) {
        const errDetail = outputSnippet.trim()
          ? `${outputSnippet.trim().slice(0, 600)}（退出码: ${code ?? 'unknown'}）`
          : `agy login 退出码: ${code ?? 'unknown'}`;
        writeState({
          ...latest,
          status: 'failed',
          finishedAt: new Date().toISOString(),
          exitCode: code,
          message: '官方登录未完成或已退出',
          error: errDetail,
        });
        return;
      }

      writeState({
        ...latest,
        status: 'refreshing_usage',
        message: '登录成功，正在刷新新账号的实时配额…',
      });

      try {
        if (typeof onCompleted === 'function') {
          await onCompleted({
            binPath: bin.path,
            targetSlotId: latest.targetSlotId,
          });
        }
        markUsageRefreshed('');
      } catch (err) {
        writeState({
          ...readState(),
          status: 'completed',
          finishedAt: new Date().toISOString(),
          usageRefreshed: false,
          message: '官方登录已完成，但刷新新账号用量时发生错误，可点击「刷新当前用量」重试。',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    return {
      started: true,
      switchState: state,
    };
  }

  function cancelSwitch() {
    const state = readState();
    if (!ACTIVE_SWITCH_STATUSES.includes(state.status)) {
      if (state.status !== 'idle') {
        const reset = writeState(defaultSwitchState());
        return { cancelled: false, dismissed: true, switchState: reset };
      }
      return { cancelled: false, dismissed: false, switchState: state };
    }

    const child = activeChild;
    const pid = state.pid;
    cleanupProcess();

    if (child) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    } else if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid);
      } catch {
        // ESRCH or already exited
      }
    }

    const cancelled = writeState({
      ...state,
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      message: '已取消官方登录等待。如需重新登录，请再次点击切换或在终端运行 agy login。',
      error: null,
    });
    return { cancelled: true, dismissed: false, switchState: cancelled };
  }

  return {
    startSwitch,
    cancelSwitch,
    getSwitchState,
    reconcileWithAuth,
    markUsageRefreshed,
  };
}
