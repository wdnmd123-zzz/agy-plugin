import { readFileSync } from 'node:fs';
import {
  classifyQuotaError,
  extractModelFromTranscriptTail,
  extractTitleFromAnnotation,
  parseResetTimeFromError,
} from '../lib/quota.mjs';
import { enqueueHookEvent, getDataPaths } from '../lib/store.mjs';

function emitEmpty() {
  process.stdout.write('{}');
}

function main() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    emitEmpty();
    return;
  }
  if (!raw.trim()) {
    emitEmpty();
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    emitEmpty();
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    emitEmpty();
    return;
  }

  const cid = typeof payload.conversationId === 'string' ? payload.conversationId.trim() : '';
  if (!cid) {
    emitEmpty();
    return;
  }

  // Skip subagents: root conversation ID is set and differs from current conversation ID.
  const rootCid = String(process.env.ANTIGRAVITY_ROOT_CONVERSATION_ID || '').trim();
  if (rootCid && rootCid !== cid) {
    emitEmpty();
    return;
  }

  const eventName = String(payload.hookEventName || '');
  const nowMs = Date.now();
  const { eventsDir } = getDataPaths();

  if (eventName === 'PreInvocation') {
    if (Number(payload.invocationNum) === 0) {
      enqueueHookEvent(
        {
          type: 'turn_started',
          conversationId: cid,
          at: nowMs,
        },
        eventsDir,
      );
    }
    emitEmpty();
    return;
  }

  if (eventName === 'Stop') {
    const reason = String(payload.terminationReason || '');
    if (reason === 'USER_CANCELED') {
      enqueueHookEvent(
        {
          type: 'user_canceled',
          conversationId: cid,
          at: nowMs,
        },
        eventsDir,
      );
      emitEmpty();
      return;
    }

    if (reason === 'NO_TOOL_CALL') {
      enqueueHookEvent(
        {
          type: 'turn_completed',
          conversationId: cid,
          at: nowMs,
        },
        eventsDir,
      );
      emitEmpty();
      return;
    }

    if (reason === 'ERROR') {
      const errorText = String(payload.error || '');
      const classified = classifyQuotaError(errorText);
      if (classified.kind === 'quota_exhausted' || classified.kind === 'rate_limited') {
        const transcriptPath =
          typeof payload.transcriptPath === 'string' ? payload.transcriptPath.trim() : '';
        const artifactDir =
          typeof payload.artifactDirectoryPath === 'string'
            ? payload.artifactDirectoryPath.trim()
            : '';
        let modelName = typeof payload.modelName === 'string' ? payload.modelName.trim() : '';
        if (!modelName || modelName.toLowerCase() === 'auto') {
          modelName = extractModelFromTranscriptTail(transcriptPath) || modelName || 'auto';
        }
        const title = extractTitleFromAnnotation(cid, artifactDir);
        const parsedResetAt = parseResetTimeFromError(errorText, nowMs);
        enqueueHookEvent(
          {
            type: 'quota_paused',
            conversationId: cid,
            modelName,
            projectId: String(process.env.ANTIGRAVITY_PROJECT_ID || '').trim(),
            title,
            transcriptPath,
            error: classified.diagnostic,
            errorKind: classified.kind,
            parsedResetAt,
            pausedAt: nowMs,
            at: nowMs,
          },
          eventsDir,
        );
      }
    }
  }

  emitEmpty();
}

try {
  main();
} catch {
  // Always fail open so hooks never block normal turns.
  try {
    emitEmpty();
  } catch {}
}
