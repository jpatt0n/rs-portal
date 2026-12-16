const globalConfig = window.RENDER_STREAMING_CONFIG || {};
const signalingBaseUrl = (globalConfig.signalingBaseUrl || location.origin).replace(/\/$/, '');
const DEFAULT_ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302'] }];
const FALLBACK_BASE_PATH = window.location.pathname.startsWith('/rs') ? '/rs' : '';

function normalizeBasePath(path) {
  if (typeof path !== 'string') {
    return '';
  }
  const trimmed = path.trim();
  if (!trimmed || trimmed === '/') {
    return '';
  }
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeadingSlash.endsWith('/') ? withLeadingSlash.slice(0, -1) : withLeadingSlash;
}

export async function getServerConfig(signal) {
  const protocolEndPoint = signalingBaseUrl + '/config';
  const createResponse = await fetch(protocolEndPoint, { signal, cache: 'no-store' });
  if (!createResponse.ok) throw new Error('Studio unavailable');
  return await createResponse.json();
}

export function getBasePath() {
  return normalizeBasePath(globalConfig.basePath || FALLBACK_BASE_PATH);
}

export function getRTCConfiguration() {
  let config = {};
  config.sdpSemantics = 'unified-plan';
  if (Array.isArray(globalConfig.iceServers) && globalConfig.iceServers.length > 0) {
    config.iceServers = globalConfig.iceServers;
  } else {
    config.iceServers = DEFAULT_ICE_SERVERS;
  }
  return config;
}
