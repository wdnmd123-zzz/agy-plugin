import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, extname, normalize, win32, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_FULL_READ_BYTES = 8 * 1024 * 1024;
const TAIL_READ_BYTES = 2 * 1024 * 1024;

// Tool name -> { argKeys, action }
const FILE_TOOL_SPECS = new Map([
  ['read_file', { argKeys: ['Path', 'path'], action: 'read' }],
  ['view_file', { argKeys: ['AbsolutePath', 'Path', 'path'], action: 'read' }],
  ['view_file_outline', { argKeys: ['AbsolutePath', 'Path'], action: 'read' }],
  ['view_code_item', { argKeys: ['File', 'Path'], action: 'read' }],
  ['write_file', { argKeys: ['Path', 'path'], action: 'write' }],
  ['write_to_file', { argKeys: ['TargetFile', 'Path'], action: 'write' }],
  ['edit_file', { argKeys: ['Path', 'path'], action: 'edit' }],
  ['replace_file_content', { argKeys: ['TargetFile', 'Path'], action: 'edit' }],
  ['multi_replace_file_content', { argKeys: ['TargetFile', 'Path'], action: 'edit' }],
  ['list_dir', { argKeys: ['DirectoryPath', 'Path'], action: 'read' }],
]);

const TRAILING_PUNCT_RE = /[.,;:!?'"`)\]}<>，。；：！？、“”‘’）】》…]+$/;
const LEADING_PUNCT_RE = /^[('"`<\[（【《“‘]+/;

/**
 * Decode a JSON-stringified tool argument value if needed.
 * In Antigravity transcripts, tool_calls[].args values are often JSON-encoded strings
 * like `"\"C:\\\\Users\\\\foo.md\""`.
 */
export function unwrapToolArg(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!s) return '';
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === 'string') return parsed.trim();
    } catch {
      return s.slice(1, -1).trim();
    }
  }
  return s;
}

/**
 * Split optional `#L10-L20` or `:10:5` line anchor from a file URI or path.
 */
function splitAnchor(raw) {
  let anchor = '';
  let body = raw;
  const hashIdx = body.indexOf('#');
  if (hashIdx >= 0) {
    anchor = body.slice(hashIdx + 1).trim();
    body = body.slice(0, hashIdx);
  }
  const qIdx = body.indexOf('?');
  if (qIdx >= 0) {
    body = body.slice(0, qIdx);
  }
  return { body, anchor };
}

/**
 * Safe decodeURIComponent that tolerates literal `%` characters in filenames.
 */
function safeDecodeUri(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str.replace(/%[0-9A-Fa-f]{2}/g, (m) => {
      try {
        return decodeURIComponent(m);
      } catch {
        return m;
      }
    });
  }
}

/**
 * Convert a `file://` URL (including Windows drive variants like `file:///D:/...` or `file://D:/...`)
 * into a local filesystem path + optional line anchor.
 */
export function parseFileUri(uriStr, platform = process.platform) {
  if (typeof uriStr !== 'string') return null;
  const trimmed = uriStr.trim();
  if (!/^file:\/\//i.test(trimmed)) return null;

  const { body, anchor } = splitAnchor(trimmed);

  // Normalize non-standard `file://D:/...` -> `file:///D:/...`
  const fixedBody = body.replace(/^file:\/\/([a-zA-Z]:[\\/])/, 'file:///$1');

  let localPath = '';
  try {
    if (platform === 'win32' || /^file:\/\/\/[a-zA-Z]:/i.test(fixedBody)) {
      // Handle Windows drive paths reliably even on non-win32 platforms (e.g. unit tests)
      const driveMatch = fixedBody.match(/^file:\/\/\/([a-zA-Z]:.*)$/);
      if (driveMatch) {
        localPath = win32.normalize(safeDecodeUri(driveMatch[1]).replace(/\//g, '\\'));
      } else if (/^file:\/\/[^/]+\/[^/]+/.test(fixedBody) && !fixedBody.startsWith('file:///')) {
        // UNC path: file://server/share/path
        const uncRest = safeDecodeUri(fixedBody.slice('file://'.length));
        localPath = '\\\\' + uncRest.replace(/\//g, '\\');
      } else {
        localPath = fileURLToPath(fixedBody);
      }
    } else {
      localPath = fileURLToPath(fixedBody);
    }
  } catch {
    const rest = safeDecodeUri(fixedBody.replace(/^file:\/\//i, ''));
    if (/^\/[a-zA-Z]:/.test(rest)) {
      localPath = win32.normalize(rest.slice(1).replace(/\//g, '\\'));
    } else if (/^[a-zA-Z]:/.test(rest)) {
      localPath = win32.normalize(rest.replace(/\//g, '\\'));
    } else if (rest.startsWith('/')) {
      localPath = posix.normalize(rest);
    } else {
      return null;
    }
  }

  if (!localPath || localPath.includes('\0')) return null;
  return { path: localPath, anchor };
}

/**
 * Normalize a raw candidate local path (Windows or POSIX) and strip trailing `:line:col` / `#L10`.
 */
export function normalizeLocalPath(raw, platform = process.platform) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s || s.includes('\0') || /[\r\n]/.test(s)) return null;

  if (/^file:\/\//i.test(s)) {
    return parseFileUri(s, platform);
  }

  // Strip surrounding quotes/brackets
  s = s.replace(LEADING_PUNCT_RE, '').replace(TRAILING_PUNCT_RE, '').trim();
  if (!s) return null;

  let anchor = '';
  const hashMatch = s.match(/#(L\d+(?:-L?\d+)?)$/i);
  if (hashMatch) {
    anchor = hashMatch[1];
    s = s.slice(0, -hashMatch[0].length);
  } else {
    // Strip trailing :line or :line:col (e.g. D:\foo\bar.ts:42:10)
    const lineMatch = s.match(/:(\d+(?::\d+)?)$/);
    if (lineMatch && s.length - lineMatch[0].length > 3) {
      anchor = 'L' + lineMatch[1].replace(':', ':');
      s = s.slice(0, -lineMatch[0].length);
    }
  }

  // Windows absolute path: C:\... or C:/... or \\server\share\...
  if (/^[a-zA-Z]:[\\/]/.test(s)) {
    const drive = s[0].toUpperCase();
    const rest = s.slice(1).replace(/\//g, '\\');
    // Reject obvious wildcards or invalid Windows filename chars (excluding drive colon)
    if (/[*?"<>|]/.test(rest)) return null;
    const norm = win32.normalize(drive + rest);
    if (norm.length <= 3) return null; // bare "C:\" is too generic unless explicit
    return { path: norm, anchor };
  }

  if (/^\\\\[^\\/\s]+\\[^\\/\s]+/.test(s)) {
    if (/[*?"<>|]/.test(s)) return null;
    return { path: win32.normalize(s), anchor };
  }

  // POSIX absolute path (only treat as local on non-win32)
  if (platform !== 'win32' && /^\/(?:Users|home|var|tmp|etc|opt|mnt|Volumes|srv|root|Applications)\//.test(s)) {
    return { path: posix.normalize(s), anchor };
  }

  return null;
}

/**
 * Deduplication key for paths (case-insensitive on Windows).
 */
export function pathKey(p, platform = process.platform) {
  const n = platform === 'win32' ? win32.normalize(p) : normalize(p);
  const trimmed = n.length > 3 ? n.replace(/[\\/]+$/, '') : n;
  return platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

/**
 * Inspect filesystem metadata safely.
 */
export function statPathSafe(p) {
  try {
    const st = statSync(p);
    return {
      exists: true,
      isDir: st.isDirectory(),
      isFile: st.isFile(),
      size: st.isFile() ? st.size : 0,
      mtimeMs: st.mtimeMs || 0,
    };
  } catch {
    const parent = dirname(p);
    let parentExists = false;
    try {
      parentExists = parent !== p && existsSync(parent) && statSync(parent).isDirectory();
    } catch {}
    return {
      exists: false,
      isDir: false,
      isFile: false,
      size: 0,
      mtimeMs: 0,
      parentExists,
    };
  }
}

/**
 * Extract local file references from a block of markdown/plain text (e.g. AGY reply or clipboard).
 * Returns array of `{ path, anchor, label, explicitUri }`.
 */
export function extractPathsFromText(text, { platform = process.platform, requireExistsForBare = true, existsFn = existsSync } = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const results = [];
  const seenLocal = new Set();

  const pushCandidate = (parsed, label, explicitUri) => {
    if (!parsed || !parsed.path) return;
    if (!explicitUri && requireExistsForBare) {
      let ok = false;
      try {
        ok = Boolean(existsFn(parsed.path));
      } catch {
        ok = false;
      }
      if (!ok) return;
    }
    const key = pathKey(parsed.path, platform);
    if (seenLocal.has(key)) return;
    seenLocal.add(key);
    results.push({
      path: parsed.path,
      anchor: parsed.anchor || '',
      label: label || '',
      explicitUri: Boolean(explicitUri),
    });
  };

  // 1. Markdown links: [label](file:///...) or [label](D:/...)
  const mdLinkRe = /\[([^\]]{1,200})\]\((file:\/\/\/?[^)\s]+|[a-zA-Z]:[\\/][^)\r\n]+)\)/g;
  let m;
  while ((m = mdLinkRe.exec(text)) !== null) {
    const label = m[1].trim();
    const target = m[2].trim();
    const isUri = /^file:\/\//i.test(target);
    const parsed = isUri ? parseFileUri(target, platform) : normalizeLocalPath(target, platform);
    pushCandidate(parsed, label, isUri);
  }

  // 2. Raw file:// URIs anywhere in text
  const rawUriRe = /file:\/\/\/?[^\s<>'")\]`]+/gi;
  while ((m = rawUriRe.exec(text)) !== null) {
    const raw = m[0].replace(TRAILING_PUNCT_RE, '');
    const parsed = parseFileUri(raw, platform);
    pushCandidate(parsed, '', true);
  }

  // 3. Backtick-quoted or double-quoted paths (allows spaces inside paths, e.g. `D:\My Folder\a.png`)
  const quotedRe = /`([^`\r\n]{4,400})`|"([^"\r\n]{4,400})"/g;
  while ((m = quotedRe.exec(text)) !== null) {
    const inner = (m[1] || m[2] || '').trim();
    if (!inner || /^https?:\/\//i.test(inner)) continue;
    const isUri = /^file:\/\//i.test(inner);
    const parsed = isUri ? parseFileUri(inner, platform) : normalizeLocalPath(inner, platform);
    pushCandidate(parsed, '', isUri);
  }

  // 4. Bare Windows absolute paths (no spaces, handles Chinese/Unicode path chars)
  const bareWinRe = /(?:^|[\s(>\[（【：:='"])([a-zA-Z]:[\\/][^\s<>'"`()\[\]{}|*?，。；：！？）】》]+)/g;
  while ((m = bareWinRe.exec(text)) !== null) {
    const raw = m[1].replace(TRAILING_PUNCT_RE, '');
    const parsed = normalizeLocalPath(raw, platform);
    pushCandidate(parsed, '', false);
  }

  // 5. Bare POSIX paths on macOS/Linux
  if (platform !== 'win32') {
    const barePosixRe = /(?:^|[\s(>\[（【：:='"])(\/(?:Users|home|var|tmp|etc|opt|mnt|Volumes|srv|root|Applications)\/[^\s<>'"`()\[\]{}|*?，。；：！？）】》]+)/g;
    while ((m = barePosixRe.exec(text)) !== null) {
      const raw = m[1].replace(TRAILING_PUNCT_RE, '');
      const parsed = normalizeLocalPath(raw, platform);
      pushCandidate(parsed, '', false);
    }
  }

  return results;
}

/**
 * Parse a single clipboard string (more permissive: accepts a whole line with spaces as a path).
 */
export function extractPathsFromClipboard(text, { platform = process.platform, existsFn = existsSync } = {}) {
  if (typeof text !== 'string' || !text.trim()) return [];
  const trimmed = text.trim();

  // First try treating the entire trimmed clipboard (or each line) directly as a single path/URI
  const direct = [];
  const seen = new Set();
  const tryDirect = (line) => {
    const clean = line.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
    if (!clean) return;
    const isUri = /^file:\/\//i.test(clean);
    const parsed = isUri ? parseFileUri(clean, platform) : normalizeLocalPath(clean, platform);
    if (!parsed) return;
    const key = pathKey(parsed.path, platform);
    if (seen.has(key)) return;
    seen.add(key);
    direct.push({ path: parsed.path, anchor: parsed.anchor || '', explicitUri: isUri });
  };

  if (!trimmed.includes('\n')) {
    tryDirect(trimmed);
  } else {
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.trim()) tryDirect(line);
    }
  }

  if (direct.length > 0) return direct;

  // Fallback to general markdown/prose extraction (allow non-existing URI, require existing bare)
  return extractPathsFromText(trimmed, { platform, requireExistsForBare: true, existsFn });
}

function readTranscriptLines(filePath) {
  let fd;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size <= 0) return { lines: [], size: 0, mtimeMs: 0 };
    if (st.size <= MAX_FULL_READ_BYTES) {
      const content = readFileSync(filePath, 'utf8');
      return { lines: content.split(/\r?\n/), size: st.size, mtimeMs: st.mtimeMs };
    }
    const start = Math.max(0, st.size - TAIL_READ_BYTES);
    const len = st.size - start;
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, 'r');
    readSync(fd, buf, 0, len, start);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (start > 0 && lines.length > 0) lines.shift();
    return { lines, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return { lines: [], size: 0, mtimeMs: 0 };
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

/**
 * Build a file:// URI string for a local path (for copy-link action).
 */
export function toFileUri(localPath, anchor = '') {
  try {
    const base = pathToFileURL(localPath).href;
    return anchor ? `${base}#${anchor}` : base;
  } catch {
    const normalized = localPath.replace(/\\/g, '/');
    const prefix = normalized.startsWith('/') ? 'file://' : 'file:///';
    return anchor ? `${prefix}${normalized}#${anchor}` : `${prefix}${normalized}`;
  }
}

/**
 * Parse a conversation's transcript.jsonl and return deduplicated local file items
 * separated/tagged by source (`reply` vs `tool`), ordered newest-first.
 */
export function extractFilesFromTranscript(
  filePath,
  { platform = process.platform, statFn = statPathSafe, existsFn = existsSync } = {},
) {
  const { lines, size, mtimeMs } = readTranscriptLines(filePath);
  const byKey = new Map();
  let seq = 0;

  const upsert = ({ path: fileP, anchor = '', label = '', source, action = '', createdAt = '' }) => {
    const key = pathKey(fileP, platform);
    seq += 1;
    const existing = byKey.get(key);
    if (existing) {
      existing.lastSeq = seq;
      existing.count += 1;
      if (createdAt) existing.lastSeenAt = createdAt;
      if (anchor) existing.anchor = anchor;
      if (label && !existing.label) existing.label = label;
      if (source === 'reply') existing.fromReply = true;
      if (source === 'tool') {
        existing.fromTool = true;
        if (action) existing.toolActions.add(action);
      }
      return;
    }
    const name = platform === 'win32' ? win32.basename(fileP) : basename(fileP);
    const dir = platform === 'win32' ? win32.dirname(fileP) : dirname(fileP);
    const ext = extname(name).toLowerCase();
    const item = {
      key,
      path: fileP,
      name: name || fileP,
      dir,
      ext,
      anchor,
      label,
      fromReply: source === 'reply',
      fromTool: source === 'tool',
      toolActions: new Set(action ? [action] : []),
      count: 1,
      firstSeq: seq,
      lastSeq: seq,
      lastSeenAt: createdAt || '',
    };
    byKey.set(key, item);
  };

  for (const raw of lines) {
    if (!raw || !raw.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }
    if (obj.type !== 'PLANNER_RESPONSE') continue;

    const createdAt = typeof obj.created_at === 'string' ? obj.created_at : '';

    // 1. Extract from AGY reply content
    if (typeof obj.content === 'string' && obj.content.trim()) {
      const found = extractPathsFromText(obj.content, {
        platform,
        requireExistsForBare: true,
        existsFn,
      });
      for (const f of found) {
        upsert({
          path: f.path,
          anchor: f.anchor,
          label: f.label,
          source: 'reply',
          createdAt,
        });
      }
    }

    // 2. Extract from tool_calls (read/write/edit files)
    if (Array.isArray(obj.tool_calls)) {
      for (const tc of obj.tool_calls) {
        const spec = FILE_TOOL_SPECS.get(String(tc?.name || ''));
        if (!spec || !tc?.args || typeof tc.args !== 'object') continue;
        for (const argKey of spec.argKeys) {
          if (tc.args[argKey] !== undefined) {
            const rawVal = unwrapToolArg(tc.args[argKey]);
            const parsed = normalizeLocalPath(rawVal, platform);
            if (parsed) {
              upsert({
                path: parsed.path,
                anchor: parsed.anchor,
                source: 'tool',
                action: spec.action,
                createdAt,
              });
            }
            break;
          }
        }
      }
    }
  }

  // Sort newest-first and enrich with filesystem metadata
  const items = [...byKey.values()]
    .sort((a, b) => b.lastSeq - a.lastSeq)
    .map((item) => {
      const st = statFn(item.path);
      return {
        path: item.path,
        name: item.name,
        dir: item.dir,
        ext: item.ext,
        anchor: item.anchor,
        label: item.label,
        fileUri: toFileUri(item.path, item.anchor),
        fromReply: item.fromReply,
        fromTool: item.fromTool,
        toolActions: [...item.toolActions],
        count: item.count,
        lastSeenAt: item.lastSeenAt,
        exists: st.exists,
        isDir: st.isDir,
        isFile: st.isFile,
        size: st.size,
        parentExists: st.exists ? true : Boolean(st.parentExists),
      };
    });

  return {
    items,
    transcriptSize: size,
    transcriptMtimeMs: mtimeMs,
  };
}
