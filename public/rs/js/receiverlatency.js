// Interactive clients prefer fresh media. These are hints: WebRTC still adapts to jitter/loss.
// null restores the browser's automatic policy; older browsers retain their normal behavior.
function normalizeTarget(value) {
  if (value === null) return null;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 4000 ? value : 0;
}

export function getVideoJitterBufferTarget(config = {}) {
  return normalizeTarget(config.videoJitterBufferTargetMs);
}

export function getAudioJitterBufferTarget(config = {}) {
  return normalizeTarget(config.audioJitterBufferTargetMs);
}

function configureReceiver(receiver, kind, targetMs, label) {
  if (receiver?.track?.kind !== kind) return `not-${kind}`;
  try {
    if ('jitterBufferTarget' in receiver) {
      receiver.jitterBufferTarget = targetMs;
      return 'jitterBufferTarget';
    }
    if ('playoutDelayHint' in receiver) {
      // Chromium's older hint uses seconds; the standard property uses milliseconds.
      receiver.playoutDelayHint = targetMs === null ? null : targetMs / 1000;
      return 'playoutDelayHint';
    }
  } catch (error) {
    console.warn(`${label} latency hint was rejected; retaining browser playback policy.`, error);
    return 'rejected';
  }
  return 'unsupported';
}

export function configureVideoReceiver(receiver, targetMs) {
  return configureReceiver(receiver, 'video', targetMs, 'Video');
}

export function configureAudioReceiver(receiver, targetMs) {
  return configureReceiver(receiver, 'audio', targetMs, 'Audio');
}
