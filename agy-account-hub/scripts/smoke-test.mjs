import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import {
  buildWindowsSwitchScript,
  createSwitchController,
  parseUsageOutput,
} from '../server/agy-cli.mjs';
import {
  enrichSlotsWithCountdowns,
  loadState,
  resolveSlotIdForAccount,
  saveSnapshotToSlot,
  updateSlot,
} from '../server/store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// 1. parseUsageOutput fixtures
// ---------------------------------------------------------------------------
{
  const standardJson = JSON.stringify({
    command: {
      data: {
        plan: 'Google AI Pro',
        groups: [
          {
            id: 'gemini',
            description: 'Gemini Models',
            buckets: [
              { id: 'gemini-5h', remaining_fraction: 0.72, reset_time: '2026-12-22T05:00:00Z' },
              { id: 'gemini-weekly', remaining_fraction: 0.85, reset_time: '2026-12-28T00:00:00Z' },
            ],
          },
          {
            id: '3p',
            description: 'Claude & GPT',
            buckets: [
              { id: '3p-5h', remaining_fraction: 0.4, reset_time: '2026-12-22T04:00:00Z' },
              { id: '3p-weekly', remaining_fraction: 0.55, reset_time: '2026-12-28T00:00:00Z', status: 'active' },
            ],
          },
        ],
      },
    },
  });
  const parsed = parseUsageOutput(standardJson);
  assert.equal(parsed.parseMode, 'json');
  assert.equal(parsed.planLabel, 'Google AI Pro');
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.groups[0].buckets[0].remainingPercent, 72);
  assert.equal(parsed.groups[0].buckets[0].label, '5 小时窗口');
  assert.equal(parsed.groups[0].buckets[1].label, '周配额窗口');
  assert.equal(parsed.groups[1].buckets[0].remainingPercent, 40);
}

{
  const ndjson = [
    JSON.stringify({ type: 'status', message: 'fetching' }),
    JSON.stringify({
      type: 'command_result',
      command: {
        data: {
          groups: [
            {
              id: 'gemini',
              name: 'Gemini',
              buckets: [{ id: 'gemini-5h', remainingFraction: 0.33, resetTime: '2026-12-22T06:00:00Z' }],
            },
          ],
        },
      },
    }),
  ].join('\n');
  const parsed = parseUsageOutput(ndjson);
  assert.equal(parsed.parseMode, 'stream-json');
  assert.equal(parsed.groups.length, 1);
  assert.equal(parsed.groups[0].buckets[0].remainingPercent, 33);
}

{
  const workspaceSummary = JSON.stringify({
    command: {
      data: {
        plan: 'Gemini Team Standard',
        summary: 'Gemini Teams Quota: shared entitlement managed by Workspace admin.',
      },
    },
  });
  const parsed = parseUsageOutput(workspaceSummary);
  assert.equal(parsed.parseMode, 'summary');
  assert.equal(parsed.groups.length, 0);
  assert.equal(parsed.planLabel, 'Gemini Team Standard');
  assert.ok(parsed.summaryText.includes('Gemini Teams Quota'));
}

{
  const plainText = 'Gemini 5h: 60% remaining\nGemini Weekly: 80% remaining';
  const parsed = parseUsageOutput(plainText);
  assert.equal(parsed.parseMode, 'text_fallback');
  assert.equal(parsed.groups.length, 0);
  assert.ok(parsed.summaryText.includes('60% remaining'));
}

console.log('PASS: parseUsageOutput (4 fixtures)');

// ---------------------------------------------------------------------------
// 2. store.mjs CRUD + countdown calculations
// ---------------------------------------------------------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-account-hub-test-'));
try {
  const initial = loadState(tempDir);
  assert.equal(initial.slots.length, 2);
  assert.equal(initial.activeSlotId, 'slot-a');

  // Auto-routing regression tests
  {
    const routingState = {
      version: 1,
      activeSlotId: 'slot-a',
      slots: [
        { id: 'slot-a', label: 'A', accountHint: 'personal@example.com', note: '', snapshot: { capturedAt: '2026-12-21T20:00:00.000Z', groups: [] }, updatedAt: null },
        { id: 'slot-b', label: 'B', accountHint: '', note: '', snapshot: null, updatedAt: null },
      ],
    };
    // New email routes to unclaimed slot-b even if requestedSlotId is slot-a
    const r1 = resolveSlotIdForAccount(routingState, { accountHint: 'work@company.com', requestedSlotId: 'slot-a' });
    assert.deepEqual(r1, { slotId: 'slot-b', matchedBy: 'auto_unclaimed' });

    // Once both emails exist, exact match (case-insensitive) wins
    routingState.slots[1].accountHint = 'work@company.com';
    const r2 = resolveSlotIdForAccount(routingState, { accountHint: 'personal@example.com' });
    assert.deepEqual(r2, { slotId: 'slot-a', matchedBy: 'email' });
    const r3 = resolveSlotIdForAccount(routingState, { accountHint: 'WORK@COMPANY.COM' });
    assert.deepEqual(r3, { slotId: 'slot-b', matchedBy: 'email' });
  }

  updateSlot(tempDir, {
    slotId: 'slot-a',
    label: '个人 Pro 号',
    accountHint: 'personal@example.com',
    note: '主力开发',
  });
  updateSlot(tempDir, {
    slotId: 'slot-b',
    label: '公司 Workspace 号',
    accountHint: 'work@company.com',
  });

  saveSnapshotToSlot(tempDir, 'slot-b', {
    capturedAt: '2026-12-21T20:00:00.000Z',
    parseMode: 'json',
    planLabel: 'Google AI Pro',
    summaryText: '',
    groups: [
      {
        id: 'gemini',
        name: 'Gemini',
        buckets: [
          {
            id: 'gemini-5h',
            label: '5 小时窗口',
            remainingPercent: 10,
            resetTime: '2026-12-21T23:00:00.000Z', // past relative to nowMs below
            status: 'active',
          },
          {
            id: 'gemini-weekly',
            label: '周配额窗口',
            remainingPercent: 60,
            resetTime: '2026-12-25T00:00:00.000Z', // future relative to nowMs below
            status: 'active',
          },
        ],
      },
    ],
  });

  const nowMs = Date.parse('2026-12-22T01:00:00.000Z');
  const loaded = loadState(tempDir);
  const enriched = enrichSlotsWithCountdowns(loaded.slots, loaded.activeSlotId, nowMs);
  const slotB = enriched.find((s) => s.id === 'slot-b');
  assert.equal(slotB.isActive, false);
  assert.equal(slotB.snapshot.groups[0].buckets[0].likelyReset, true);
  assert.equal(slotB.snapshot.groups[0].buckets[1].likelyReset, false);
  assert.ok(slotB.snapshot.groups[0].buckets[1].resetInMs > 0);
  console.log('PASS: store.mjs CRUD & countdowns');

  // ---------------------------------------------------------------------------
  // 2b. buildWindowsSwitchScript & persistent switch controller (dryRun, zero real logout)
  // ---------------------------------------------------------------------------
  {
    const scriptNormal = buildWindowsSwitchScript({
      binPath: 'C:\\Tools\\agy\\bin\\agy.exe',
      statusFile: path.join(tempDir, 'switch-status.json'),
      noBrowser: false,
      targetLabel: '工作号',
      targetSlotId: 'slot-b',
      previousEmail: 'personal@example.com',
    });
    assert.ok(scriptNormal.includes('& $agy logout'));
    assert.ok(scriptNormal.includes('& $agy login'));
    assert.ok(!scriptNormal.includes('& $agy login --no-browser'));
    assert.ok(scriptNormal.includes('Write-SwitchStatus -Status "logging_out"'));
    assert.ok(scriptNormal.includes('Write-SwitchStatus -Status "awaiting_login"'));
    assert.ok(scriptNormal.includes('Write-SwitchStatus -Status "completed"'));
    assert.ok(scriptNormal.includes('Write-SwitchStatus -Status "failed"'));
    assert.ok(!scriptNormal.includes('config.json'));

    const scriptNoBrowser = buildWindowsSwitchScript({
      binPath: 'C:\\Tools\\agy\\bin\\agy.exe',
      statusFile: path.join(tempDir, 'switch-status.json'),
      noBrowser: true,
      targetLabel: '工作号',
    });
    assert.ok(scriptNoBrowser.includes('& $agy login --no-browser'));

    const swDir = path.join(tempDir, 'switch-unit');
    fs.mkdirSync(swDir, { recursive: true });
    const ctrl = createSwitchController({ dataDir: swDir });
    const startRes = await ctrl.startSwitch({
      targetSlotId: 'slot-b',
      targetLabel: '工作号',
      noBrowser: false,
      dryRun: true,
    });
    assert.equal(startRes.started, true);
    assert.equal(startRes.switchState.status, 'awaiting_login');

    const persistedPath = path.join(swDir, 'switch-status.json');
    assert.ok(fs.existsSync(persistedPath), 'switch-status.json must be persisted');
    if (process.platform === 'win32') {
      const ps1Buf = fs.readFileSync(path.join(swDir, 'official-switch.ps1'));
      assert.equal(ps1Buf[0], 0xef);
      assert.equal(ps1Buf[1], 0xbb);
      assert.equal(ps1Buf[2], 0xbf);
    }

    // Reconcile when a new signed-in email appears after switch
    const statusObj = JSON.parse(fs.readFileSync(persistedPath, 'utf8'));
    statusObj.previousEmail = 'personal@example.com';
    fs.writeFileSync(persistedPath, JSON.stringify(statusObj), 'utf8');

    const recSame = ctrl.reconcileWithAuth({ signedIn: true, accountHint: 'personal@example.com' });
    assert.equal(recSame.shouldRefreshUsage, false);
    const recDiff = ctrl.reconcileWithAuth({ signedIn: true, accountHint: 'work@company.com' });
    assert.equal(recDiff.shouldRefreshUsage, true);
    assert.equal(recDiff.targetSlotId, 'slot-b');

    const doneState = ctrl.markUsageRefreshed('work@company.com');
    assert.equal(doneState.status, 'completed');
    assert.equal(doneState.usageRefreshed, true);
    assert.equal(doneState.signedInEmail, 'work@company.com');

    // Calling cancelSwitch on terminal state resets to idle (dismiss)
    const dismissed = ctrl.cancelSwitch();
    assert.equal(dismissed.dismissed, true);
    assert.equal(dismissed.switchState.status, 'idle');

    // Calling cancelSwitch on active state marks cancelled
    await ctrl.startSwitch({ targetSlotId: 'slot-a', dryRun: true });
    const cancelled = ctrl.cancelSwitch();
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.switchState.status, 'cancelled');
    console.log('PASS: switch controller (script, BOM, persistence, reconcile, cancel/dismiss)');
  }

  // ---------------------------------------------------------------------------
  // 3. End-to-end MCP stdio server test
  // ---------------------------------------------------------------------------
  const transport = new StdioClientTransport({
    command: 'node',
    args: [path.join(root, 'server', 'index.mjs'), `--data-dir=${tempDir}`],
  });
  const client = new Client({ name: 'smoke-test-client', version: '1.0.0' });
  await client.connect(transport);

  try {
    const toolsResp = await client.listTools();
    const names = toolsResp.tools.map((t) => t.name);
    for (const expected of [
      'open_account_hub',
      'check_usage',
      'get_account_snapshots',
      'update_account_slot',
      'start_official_switch',
      'poll_switch_status',
      'cancel_official_switch',
    ]) {
      assert.ok(names.includes(expected), `missing tool: ${expected}`);
    }

    const openTool = toolsResp.tools.find((t) => t.name === 'open_account_hub');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://account-hub/app.html');
    const entrypoints = openTool._meta?.['com.google.antigravity/ui']?.entrypoints || [];
    assert.ok(entrypoints.some((e) => e.type === 'aux_pane'));
    assert.ok(entrypoints.some((e) => e.type === 'global'));

    const resList = await client.listResources();
    const appRes = resList.resources.find((r) => r.uri === 'ui://account-hub/app.html');
    assert.ok(appRes, 'missing ui://account-hub/app.html resource');
    assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

    const resRead = await client.readResource({ uri: 'ui://account-hub/app.html' });
    const html = resRead.contents?.[0]?.text || '';
    assert.ok(html.includes('<script>'), 'app.html missing bundled inline script');
    assert.ok(html.length < 1024 * 1024, 'app.html exceeds 1 MiB');

    const openCall = await client.callTool({ name: 'open_account_hub', arguments: {} });
    assert.ok(openCall.structuredContent?.slots?.length === 2);

    const snapCall = await client.callTool({ name: 'get_account_snapshots', arguments: { detectCli: false } });
    assert.equal(snapCall.structuredContent.slots[0].label, '个人 Pro 号');

    const updCall = await client.callTool({
      name: 'update_account_slot',
      arguments: { slotId: 'slot-b', note: '已通过 MCP 更新' },
    });
    assert.equal(updCall.structuredContent.slots[1].note, '已通过 MCP 更新');

    const switchGuard = await client.callTool({
      name: 'start_official_switch',
      arguments: { targetSlotId: 'slot-b', confirmLogout: false },
    });
    assert.equal(switchGuard.structuredContent.confirmationRequired, true);
    assert.equal(switchGuard.structuredContent.switchState.status, 'idle');

    console.log(`PASS: MCP stdio E2E (7 tools, app.html=${html.length} bytes)`);
  } finally {
    await client.close();
  }
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
