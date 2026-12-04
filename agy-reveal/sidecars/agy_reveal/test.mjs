import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extractFilesFromTranscript,
  extractPathsFromClipboard,
  extractPathsFromText,
  normalizeLocalPath,
  parseFileUri,
  unwrapToolArg,
} from './extractor.mjs';
import { createPanelHtml } from './ui.mjs';

test('parseFileUri decodes UTF-8 Chinese paths and strips #L anchors', () => {
  const res = parseFileUri(
    'file:///D:/Project/%E7%BB%BF%E7%BA%BD/%E5%85%AC%E5%8F%B8/%E9%A9%BE%E9%A9%B6%E8%88%B1-1.png#L10-L20',
    'win32',
  );
  assert.deepEqual(res, {
    path: 'D:\\Project\\绿纽\\公司\\驾驶舱-1.png',
    anchor: 'L10-L20',
  });
});

test('parseFileUri tolerates file://D:/ two-slash variant and spaces', () => {
  const res = parseFileUri('file://D:/aboutAI/Antigravity%20Download/demo%20file.txt', 'win32');
  assert.deepEqual(res, {
    path: 'D:\\aboutAI\\Antigravity Download\\demo file.txt',
    anchor: '',
  });
});

test('unwrapToolArg unquotes JSON-stringified Windows paths from transcript', () => {
  const raw = '"C:\\\\Users\\\\23879\\\\.gemini\\\\config\\\\plugin.json"';
  assert.equal(unwrapToolArg(raw), 'C:\\Users\\23879\\.gemini\\config\\plugin.json');
});

test('normalizeLocalPath handles drive casing, slashes, and trailing :line:col', () => {
  const res = normalizeLocalPath('d:/aboutAI/tools/agy-plugin/README.md:42:3', 'win32');
  assert.deepEqual(res, {
    path: 'D:\\aboutAI\\tools\\agy-plugin\\README.md',
    anchor: 'L42:3',
  });
});

test('extractPathsFromText extracts markdown file:// links, backticked spaced paths, and bare paths', () => {
  const existing = new Set([
    'D:\\aboutAI\\Antigravity Download\\report final.pdf',
    'D:\\aboutAI\\tools\\agy-plugin\\README.md',
  ]);
  const text = [
    '参考 [驾驶舱.png](file:///D:/Project/%E9%A9%BE%E9%A9%B6%E8%88%B1.png#L5)',
    '以及本地文件 `D:\\aboutAI\\Antigravity Download\\report final.pdf`',
    '还有 D:\\aboutAI\\tools\\agy-plugin\\README.md，以及不存在的示例 C:\\fake\\nope.txt。',
  ].join('\n');

  const items = extractPathsFromText(text, {
    platform: 'win32',
    requireExistsForBare: true,
    existsFn: (p) => existing.has(p),
  });

  assert.equal(items.length, 3);
  assert.equal(items[0].path, 'D:\\Project\\驾驶舱.png');
  assert.equal(items[0].anchor, 'L5');
  assert.equal(items[1].path, 'D:\\aboutAI\\Antigravity Download\\report final.pdf');
  assert.equal(items[2].path, 'D:\\aboutAI\\tools\\agy-plugin\\README.md');
});

test('extractPathsFromClipboard handles quoted Windows path with spaces', () => {
  const res = extractPathsFromClipboard('"D:\\aboutAI\\Antigravity Download\\my video.mp4"', {
    platform: 'win32',
  });
  assert.equal(res.length, 1);
  assert.equal(res[0].path, 'D:\\aboutAI\\Antigravity Download\\my video.mp4');
});

test('extractFilesFromTranscript merges reply and tool files newest-first', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-reveal-test-'));
  try {
    const existingFile = join(dir, 'hello.txt');
    writeFileSync(existingFile, 'hi', 'utf8');
    const transcript = join(dir, 'transcript.jsonl');
    const lines = [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-04T01:00:00Z',
        content: '',
        tool_calls: [{ name: 'write_file', args: { Path: JSON.stringify(existingFile) } }],
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-04T01:01:00Z',
        content: `已生成 [hello.txt](file:///${existingFile.replace(/\\/g, '/')}#L1-L3) 和 [missing.md](file:///D:/nonexistent_xyz_123/missing.md)`,
      }),
    ];
    writeFileSync(transcript, lines.join('\n') + '\n', 'utf8');

    const { items } = extractFilesFromTranscript(transcript, { platform: process.platform });
    assert.equal(items.length, 2);
    assert.equal(items[0].name, 'missing.md');
    assert.equal(items[0].exists, false);
    assert.equal(items[0].fromReply, true);
    assert.equal(items[1].name, 'hello.txt');
    assert.equal(items[1].exists, true);
    assert.equal(items[1].fromReply, true);
    assert.equal(items[1].fromTool, true);
    assert.deepEqual(items[1].toolActions, ['write']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createPanelHtml produces syntactically valid embedded JS', () => {
  const html = createPanelHtml();
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match, 'embedded script block must exist');
  // Parsing via Function constructor catches any syntax/regex escaping bugs immediately
  assert.doesNotThrow(() => new Function(match[1]));
});
