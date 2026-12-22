import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VALID_SLOT_IDS = ['slot-a', 'slot-b'];

export function resolveDataDir(argv = process.argv) {
  const arg = argv.find((a) => a.startsWith('--data-dir='));
  const raw = arg ? arg.slice('--data-dir='.length).trim() : '';
  if (raw && !raw.includes('${PLUGIN_DATA}')) {
    return path.resolve(raw);
  }
  const envDir = (process.env.PLUGIN_DATA || '').trim();
  if (envDir && !envDir.includes('${PLUGIN_DATA}')) {
    return path.resolve(envDir);
  }
  return path.join(os.homedir(), '.gemini', 'config', 'agy-account-hub-data');
}

function defaultState() {
  return {
    version: 1,
    activeSlotId: 'slot-a',
    slots: [
      {
        id: 'slot-a',
        label: '账号 A（如个人号）',
        accountHint: '',
        note: '',
        snapshot: null,
        updatedAt: null,
      },
      {
        id: 'slot-b',
        label: '账号 B（如工作号）',
        accountHint: '',
        note: '',
        snapshot: null,
        updatedAt: null,
      },
    ],
  };
}

function stateFilePath(dataDir) {
  return path.join(dataDir, 'state.json');
}

function sanitizeText(value, maxLen = 120) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function sanitizeSlot(raw, fallback) {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const snapshot =
    raw.snapshot && typeof raw.snapshot === 'object'
      ? {
          capturedAt: typeof raw.snapshot.capturedAt === 'string' ? raw.snapshot.capturedAt : null,
          parseMode: typeof raw.snapshot.parseMode === 'string' ? raw.snapshot.parseMode : 'unknown',
          planLabel: typeof raw.snapshot.planLabel === 'string' ? raw.snapshot.planLabel : '',
          summaryText: typeof raw.snapshot.summaryText === 'string' ? raw.snapshot.summaryText : '',
          groups: Array.isArray(raw.snapshot.groups) ? raw.snapshot.groups : [],
        }
      : null;

  return {
    id: fallback.id,
    label: sanitizeText(raw.label, 60) || fallback.label,
    accountHint: sanitizeText(raw.accountHint, 120),
    note: sanitizeText(raw.note, 200),
    snapshot,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

export function loadState(dataDir) {
  const fallback = defaultState();
  const filePath = stateFilePath(dataDir);
  if (!fs.existsSync(filePath)) return fallback;

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return fallback;

    const rawSlots = Array.isArray(parsed.slots) ? parsed.slots : [];
    const slots = fallback.slots.map((def) => {
      const match = rawSlots.find((s) => s && s.id === def.id);
      return sanitizeSlot(match, def);
    });
    const activeSlotId = VALID_SLOT_IDS.includes(parsed.activeSlotId)
      ? parsed.activeSlotId
      : 'slot-a';

    return {
      version: 1,
      activeSlotId,
      slots,
    };
  } catch {
    return fallback;
  }
}

export function saveState(dataDir, state) {
  fs.mkdirSync(dataDir, { recursive: true });
  const filePath = stateFilePath(dataDir);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(state, null, 2);

  fs.writeFileSync(tmpPath, payload, 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Fallback overwrite on Windows when rename hits transient EPERM/EBUSY
    fs.writeFileSync(filePath, payload, 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
  }
  return state;
}

export function updateSlot(dataDir, { slotId, label, accountHint, note, setActive, clearSnapshot }) {
  if (!VALID_SLOT_IDS.includes(slotId)) {
    throw new Error(`无效的槽位 ID: ${slotId}（仅支持 slot-a 或 slot-b）`);
  }
  const state = loadState(dataDir);
  const slot = state.slots.find((s) => s.id === slotId);
  if (!slot) throw new Error(`未找到槽位: ${slotId}`);

  if (typeof label === 'string') {
    const trimmed = sanitizeText(label, 60);
    if (trimmed) slot.label = trimmed;
  }
  if (typeof accountHint === 'string') {
    slot.accountHint = sanitizeText(accountHint, 120);
  }
  if (typeof note === 'string') {
    slot.note = sanitizeText(note, 200);
  }
  if (clearSnapshot === true) {
    slot.snapshot = null;
  }
  slot.updatedAt = new Date().toISOString();

  if (setActive === true) {
    state.activeSlotId = slotId;
  }

  return saveState(dataDir, state);
}

export function resolveSlotIdForAccount(state, { accountHint = '', requestedSlotId = null } = {}) {
  const email = typeof accountHint === 'string' ? accountHint.trim().toLowerCase() : '';
  const slots = Array.isArray(state?.slots) ? state.slots : [];

  if (email) {
    const emailMatch = slots.find(
      (s) => s && typeof s.accountHint === 'string' && s.accountHint.trim().toLowerCase() === email
    );
    if (emailMatch) {
      return { slotId: emailMatch.id, matchedBy: 'email' };
    }

    if (VALID_SLOT_IDS.includes(requestedSlotId)) {
      const reqSlot = slots.find((s) => s && s.id === requestedSlotId);
      if (reqSlot && !(reqSlot.accountHint || '').trim()) {
        return { slotId: requestedSlotId, matchedBy: 'requested_unclaimed' };
      }
    }

    const unclaimedEmpty = slots.find(
      (s) => s && !(s.accountHint || '').trim() && !s.snapshot
    );
    if (unclaimedEmpty) {
      return { slotId: unclaimedEmpty.id, matchedBy: 'auto_unclaimed' };
    }

    const unclaimedAny = slots.find((s) => s && !(s.accountHint || '').trim());
    if (unclaimedAny) {
      return { slotId: unclaimedAny.id, matchedBy: 'auto_unclaimed' };
    }

    return {
      slotId: VALID_SLOT_IDS.includes(requestedSlotId) ? requestedSlotId : state.activeSlotId,
      matchedBy: 'fallback',
    };
  }

  return {
    slotId: VALID_SLOT_IDS.includes(requestedSlotId) ? requestedSlotId : state.activeSlotId,
    matchedBy: 'no_email',
  };
}

export function saveSnapshotToSlot(dataDir, slotId, normalizedUsage) {
  const state = loadState(dataDir);
  const targetId = VALID_SLOT_IDS.includes(slotId) ? slotId : state.activeSlotId;
  const slot = state.slots.find((s) => s.id === targetId);
  if (!slot) return state;

  slot.snapshot = {
    capturedAt: normalizedUsage.capturedAt || new Date().toISOString(),
    parseMode: normalizedUsage.parseMode || 'unknown',
    planLabel: sanitizeText(normalizedUsage.planLabel || '', 100),
    summaryText: sanitizeText(normalizedUsage.summaryText || '', 1000),
    groups: Array.isArray(normalizedUsage.groups) ? normalizedUsage.groups : [],
  };
  slot.updatedAt = new Date().toISOString();

  return saveState(dataDir, state);
}

export function enrichSlotsWithCountdowns(slots, activeSlotId, nowMs = Date.now()) {
  return slots.map((slot) => {
    const isActive = slot.id === activeSlotId;
    const snap = slot.snapshot;
    if (!snap) {
      return {
        ...slot,
        isActive,
        ageMs: null,
      };
    }

    const capturedMs = snap.capturedAt ? Date.parse(snap.capturedAt) : NaN;
    const ageMs = Number.isFinite(capturedMs) ? Math.max(0, nowMs - capturedMs) : null;

    const groups = (Array.isArray(snap.groups) ? snap.groups : []).map((group) => ({
      ...group,
      buckets: (Array.isArray(group.buckets) ? group.buckets : []).map((bucket) => {
        const resetMs = bucket.resetTime ? Date.parse(bucket.resetTime) : NaN;
        if (!Number.isFinite(resetMs)) {
          return {
            ...bucket,
            resetInMs: null,
            likelyReset: false,
          };
        }
        const resetInMs = resetMs - nowMs;
        return {
          ...bucket,
          resetInMs,
          likelyReset: resetInMs <= 0,
        };
      }),
    }));

    return {
      ...slot,
      isActive,
      ageMs,
      snapshot: {
        ...snap,
        groups,
      },
    };
  });
}
