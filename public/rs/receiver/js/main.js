import { getServerConfig, getRTCConfiguration } from "../../js/config.js";
import { createDisplayStringArray } from "../../js/stats.js";
import { VideoPlayer } from "../../js/videoplayer.js";
import { RenderStreaming } from "../../module/renderstreaming.js";
import { Signaling, WebSocketSignaling } from "../../module/signaling.js";
import { attachLevelMeter, installMicPreview } from "./mic-check.js";
import { installMicSettings } from "./mic-settings.js";
import { createMicrophoneOutput, attachMicUplink } from "./microphone-output.js";
import { DirectorMic } from "./director-mic.js";
import { installLatencyProbe } from "../../js/latencyprobe.js";
import { configureAudioReceiver, configureVideoReceiver, getAudioJitterBufferTarget, getVideoJitterBufferTarget } from "../../js/receiverlatency.js";

/** @type {RenderStreaming} */
let renderstreaming;
/** @type {boolean} */
let useWebSocket;
let join = { phase: 'idle' };
let micPreferenceChanged = false;
/** @type {'cast'|'guest'|null} */
let admissionKind = null;
/** @type {string} */
let admissionKey = '';
/** @type {{username:string, profile:string, kind:string, microphoneEnabledByDefault?:boolean}|null} */
let admissionIdentity = null;



const statusDiv = document.getElementById('statusMessage');
const greenRoomBanner = document.getElementById('greenRoomBanner');
const greenRoomTitle = document.getElementById('greenRoomTitle');
const greenRoomDetail = document.getElementById('greenRoomDetail');
const waitingBriefingToggle = document.getElementById('waitingBriefingToggle');
const waitingBriefing = document.getElementById('waitingBriefing');
const waitingBriefingClose = document.getElementById('waitingBriefingClose');
const briefingEpisodeTitle = document.getElementById('briefingEpisodeTitle');
const briefingSceneMeta = document.getElementById('briefingSceneMeta');
const briefingTabRoles = document.getElementById('briefingTabRoles');
const briefingTabStory = document.getElementById('briefingTabStory');
const briefingRolesPane = document.getElementById('briefingRolesPane');
const briefingStoryPane = document.getElementById('briefingStoryPane');
const briefingRoleChoices = document.getElementById('briefingRoleChoices');
const briefingRoleContent = document.getElementById('briefingRoleContent');
const briefingStoryContent = document.getElementById('briefingStoryContent');
const micToggleButton = document.getElementById('micToggleButton');
const statsDiv = document.getElementById('message');
const statsPanel = document.getElementById('statsPanel');
const statsToggle = document.getElementById('statsToggle');
const connectedTools = document.getElementById('connectedTools');
const inputSettingsToggle = document.getElementById('inputSettingsToggle');
const inputSettingsPanel = document.getElementById('inputSettingsPanel');
const mouseSensitivityRange = document.getElementById('mouseSensitivityRange');
const mouseSensitivityNumber = document.getElementById('mouseSensitivityNumber');
const settingsPanel = document.getElementById('settingsPanel');
const joinButton = document.getElementById('joinButton');
const disconnectButton = document.getElementById('disconnectButton');
const micStateLabel = document.getElementById('micStateLabel');
const micRouteLabel = document.getElementById('micRouteLabel');
const webcamCheck = document.getElementById('webcamCheck');
const webcamToggleButton = document.getElementById('webcamToggleButton');
const mediaSettings = document.getElementById('mediaSettings');
const joinMediaSettings = document.getElementById('joinMediaSettings');
const connectedMediaSettings = document.getElementById('connectedMediaSettings');
const webcamStateLabel = document.getElementById('webcamStateLabel');
const videoSelect = document.querySelector('select#videoSource');
const webcamPreview = document.getElementById('webcamPreview');
const webcamPreviewPlaceholder = document.getElementById('webcamPreviewPlaceholder');

const playerDiv = document.getElementById('player');
const usernameInput = document.getElementById('usernameInput');
const micCheck = document.getElementById('micCheck');
const audioSelect = document.querySelector('select#audioSource');
const micGain = document.getElementById('micGain');
const micLevel = document.getElementById('micLevel');
const micLevelReadout = document.getElementById('micLevelReadout');
const hearMic = document.getElementById('hearMic');
const audioToolsSupported = typeof window.AudioContext === 'function';
let liveMicOutput = null;
let liveMicUplink = null;
let stopLiveMicMeter = null;
let greenRoomChannel = null;
let voiceUplinkChannel = null;
let voiceUplinkGeneration = 0;
let waitingBriefingData = null;
let waitingBriefingDismissed = false;
let waitingBriefingTab = 'roles';
let waitingBriefingRoleId = '';

const micSettings = installMicSettings(audioSelect, values => {
  localMicPreview?.update(values);
  liveMicOutput?.update(values);
  sendMicGain(values.volume);
});

const localMicPreview = hearMic && audioToolsSupported ? installMicPreview({
  listen: hearMic,
  record: document.getElementById('micRecord'),
  play: document.getElementById('micReplay'),
  testStatus: document.getElementById('micTakeStatus'),
  meter: micLevel,
  readout: micLevelReadout,
  status: document.getElementById('micTestStatus'),
  permissionRequest: () => microphonePermissionRequest,
  openStream: openMicrophoneStream,
  createOutput: buildMicrophoneOutput,
}) : null;
if (hearMic && !audioToolsSupported) {
  micGain.disabled = true;
  document.getElementById('micTestStatus').textContent = 'This browser does not support microphone testing or volume adjustment.';
}
micSettings.restore();
const videoPlayer = new VideoPlayer();
if (new URLSearchParams(window.location.search).has('latencyProbe')) {
  installLatencyProbe(videoPlayer, connectedTools,
    () => renderstreaming?._peer?.pc.getReceivers() ?? []);
}
const INPUT_CHANNEL_LABEL = "input";
const POINTER_LOCK_CONTROL_CHANNEL_LABEL = "pointer-lock-control";
const GREEN_ROOM_CHANNEL_LABEL = "green-room";
const VOICE_UPLINK_CHANNEL_LABEL = "voice-uplink";
const GREEN_ROOM_ADMITTED_BANNER_MS = 6000;
const INPUT_CHANNEL_OPEN_TIMEOUT_MS = 10000;
const INPUT_CHANNEL_RECOVERY_DELAY_MS = 1500;
const MOUSE_SENSITIVITY_STORAGE_KEY = 'lawgiven.mouseSensitivity';
const MIN_MOUSE_SENSITIVITY = 0.1;
const MAX_MOUSE_SENSITIVITY = 4;
const DEFAULT_MOUSE_SENSITIVITY = 1;
let inputChannel = null;
let pointerLockControlChannel = null;
let pointerLockControlRecoveryTimer = null;
let greenRoomRecoveryTimer = null;
let greenRoomBannerTimer = null;
/**
 * Whether this page is a guest's and requires admission. Both guests and cast
 * members also observe the host's microphone permissions.
 */
let isGreenRoomGuest = false;
/** Unity's admission decision for this connection. Null until the first host state. */
let greenRoomAdmitted = null;
let hostMicrophoneAllowed = true;
let microphoneHoldReason = '';
let hostVoiceCleanup = '';
let cameraCrew = false;
let voiceHold = false;
let voiceDirector = false;
let wakeTimer = null;
let holdReady = false;
let commandStatus = '';
let commandStatusTimer = null;
const director = new DirectorMic(() => greenRoomChannel, changeMicRoute);
let inputChannelOpenTimer = null;
let inputChannelRecoveryTimer = null;
let inputChannelRecovering = false;
let micTransceiver = null;
let webcamTransceiver = null;
let localVideoStream = null;
let localVideoTrack = null;
let webcamStartPromise = null;
let webcamCaptureGeneration = 0;
let microphoneStartPromise = null;
let microphonePermissionRequest = null;
let microphoneCaptureGeneration = 0;
let mouseSensitivity = readStoredMouseSensitivity();

setup();

window.document.oncontextmenu = function () {
  return false;     // cancel default menu
};

window.addEventListener('resize', function () {
  videoPlayer.resizeVideo();
}, true);

function leavePage() {
  join.controller?.abort();
  clearTimeout(join.timer);
  join = { phase: 'closed' };
  closeSession();
  void setWebcamEnabled(false);
}
window.addEventListener('receiver-leave', leavePage);
window.addEventListener('pagehide', leavePage);
window.addEventListener('pageshow', event => { if (event.persisted) void setup(); });

if (joinButton) {
  joinButton.addEventListener('click', onClickJoinButton);
}

if (disconnectButton) {
  disconnectButton.addEventListener('click', onClickDisconnectButton);
}

if (waitingBriefingToggle) {
  waitingBriefingToggle.addEventListener('click', () => {
    if (!waitingBriefing) return;
    const opening = waitingBriefing.hidden;
    waitingBriefingDismissed = !opening;
    waitingBriefing.hidden = !opening;
    waitingBriefingToggle.setAttribute('aria-expanded', String(opening));
  });
}

if (waitingBriefingClose) {
  waitingBriefingClose.addEventListener('click', () => {
    waitingBriefingDismissed = true;
    if (waitingBriefing) waitingBriefing.hidden = true;
    waitingBriefingToggle?.setAttribute('aria-expanded', 'false');
  });
}

briefingTabRoles?.addEventListener('click', () => setBriefingTab('roles'));
briefingTabStory?.addEventListener('click', () => setBriefingTab('story'));
for (const panel of [waitingBriefing, greenRoomBanner]) {
  for (const evt of ['keydown', 'keyup', 'mousedown', 'pointerdown', 'wheel']) {
    panel?.addEventListener(evt, event => event.stopPropagation());
  }
}

if (statsToggle && statsPanel) {
  statsToggle.addEventListener('click', () => {
    const isOpen = !statsPanel.hidden;
    closeInputSettings();
    statsPanel.hidden = isOpen;
    statsToggle.setAttribute('aria-expanded', (!isOpen).toString());
    statsToggle.classList.toggle('is-active', !isOpen);
  });
}

if (inputSettingsToggle && inputSettingsPanel) {
  inputSettingsToggle.addEventListener('click', () => {
    const isOpen = !inputSettingsPanel.hidden;
    closeStatsPanel();
    inputSettingsPanel.hidden = isOpen;
    inputSettingsToggle.setAttribute('aria-expanded', (!isOpen).toString());
    inputSettingsToggle.classList.toggle('is-active', !isOpen);
  });
}

if (mouseSensitivityRange) {
  mouseSensitivityRange.addEventListener('input', () => {
    setMouseSensitivity(mouseSensitivityRange.value);
  });
}

if (mouseSensitivityNumber) {
  mouseSensitivityNumber.addEventListener('change', () => {
    setMouseSensitivity(mouseSensitivityNumber.value);
  });
  mouseSensitivityNumber.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      mouseSensitivityNumber.blur();
    }
  });
}

for (const control of [mouseSensitivityRange, mouseSensitivityNumber, micGain, document.getElementById('micOptions')]) {
  control?.addEventListener('keydown', event => event.stopPropagation());
  control?.addEventListener('keyup', event => event.stopPropagation());
}

document.addEventListener('pointerdown', event => {
  if (!inputSettingsPanel || inputSettingsPanel.hidden) {
    return;
  }
  if (inputSettingsPanel.contains(event.target) || inputSettingsToggle?.contains(event.target)) {
    return;
  }
  closeInputSettings();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closeInputSettings();
  }
});

if (webcamCheck) {
  webcamCheck.addEventListener('change', async () => {
    await setWebcamEnabled(webcamCheck.checked);
  });
}

webcamToggleButton?.addEventListener('click', async () => {
  await setWebcamEnabled(!webcamCheck?.checked);
});

async function setWebcamEnabled(enabled) {
  if (webcamCheck) webcamCheck.checked = enabled;
  updateWebcamState();
  if (enabled) await startWebcam();
  else stopWebcam();
}

if (videoSelect) {
  videoSelect.addEventListener('change', async () => {
    if (webcamCheck && webcamCheck.checked) {
      stopWebcam();
      await startWebcam();
    }
  });
}

// The studio can be offline while the local device check remains usable.
// Each state owns its requests and next wake-up. Leaving it retires both.

function enter(phase, message = '', failures = 0) {
  join.controller?.abort();
  clearTimeout(join.timer);
  const state = join = { phase, controller: new AbortController(), failures };
  const idle = phase === 'idle';
  const pending = phase === 'waiting' || phase === 'connecting';
  joinButton.disabled = !idle && !pending;
  joinButton.textContent = pending ? 'Cancel' : isGreenRoomGuest ? 'Enter green room' : 'Join session';
  usernameInput.readOnly = !idle || isGreenRoomGuest || !admissionIdentity;
  setUiState(phase === 'connected' ? 'connected' : 'ready');
  setStatusMessage(message);
  return state;
}

function checkAgain(state, delay) {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => checkStudio(state), delay);
}

async function checkStudio(state) {
  if (join !== state) return;
  const queued = state.phase === 'waiting';
  try {
    const signal = AbortSignal.any([state.controller.signal, AbortSignal.timeout(5000)]);
    const config = await getServerConfig(signal);
    if (join !== state) return;
    if (!admissionIdentity) await setupAdmission(signal);
    if (join !== state) return;
    useWebSocket = config.useWebSocket;
    showWarningIfNeeded(config.startupMode);
    if (config.hostReady === false) {
      setStatusMessage(queued ? 'Waiting for the studio. You’ll join automatically.' : 'Studio starting up. Press Join to connect automatically.');
    } else if (queued) {
      void connect(enter('connecting', 'Connecting to the studio…', state.failures));
      return;
    } else {
      setStatusMessage(isGreenRoomGuest ? 'Studio ready. You can watch from the green room until you’re invited on air.' : 'Studio ready.');
    }
  } catch (error) {
    if (join !== state) return;
    if (error.denied) return disableAdmission(error);
    setStatusMessage(queued ? 'Studio offline. You’ll join when it opens.' : 'Studio offline. Checking automatically…');
  }
  checkAgain(state, queued ? 2000 : 6000);
}

async function setup() {
  const params = new URLSearchParams(window.location.hash.slice(1));
  admissionKind = params.has('cast') ? 'cast' : params.has('guest') ? 'guest' : null;
  admissionKey = params.get(admissionKind) || '';
  isGreenRoomGuest = admissionKind === 'guest';
  if (!admissionKey) return disableAdmission(new Error('A private cast or guest link is required.'));
  const mic = setupMicrophoneInput();
  const state = enter('idle', 'Checking studio…');
  void setupVideoInputSelect().catch(() => updateWebcamState());
  void mic.then(allowed => {
    if (canPreviewMic() && !allowed) localMicPreview?.stop('Allow microphone access in your browser to see the level.');
    updateMicState();
  });
  updateWebcamState();
  syncMouseSensitivityControls();
  videoPlayer.setMouseSensitivity(mouseSensitivity);
  await checkStudio(state);
}

function canPreviewMic() {
  return !!admissionIdentity && !waitingForCrewRoute() && micCheck?.checked &&
    hearMic?.isConnected && ['idle', 'waiting'].includes(join.phase);
}

function setUiState(state) {
  document.body.dataset.state = state;
  if (canPreviewMic()) void localMicPreview?.start();
  else if (admissionIdentity || !micCheck?.checked || (state !== 'ready' && state !== 'disconnected')) {
    localMicPreview?.stop();
  }
  const isConnected = state === 'connected';
  const showSettings = state === 'ready' || state === 'disconnected';
  // Move the same controls so capture choice and device selection have one owner across joining.
  const mediaDestination = isConnected ? connectedMediaSettings : joinMediaSettings;
  if (mediaSettings && mediaDestination && mediaSettings.parentElement !== mediaDestination) {
    mediaDestination.appendChild(mediaSettings);
  }

  if (statusDiv && settingsPanel) {
    const destination = showSettings ? settingsPanel.querySelector('.studio-actions') : settingsPanel.parentElement;
    if (destination && statusDiv.parentElement !== destination) destination.appendChild(statusDiv);
  }
  if (settingsPanel) {
    settingsPanel.style.display = showSettings ? '' : 'none';
  }

  if (connectedTools) {
    connectedTools.hidden = !isConnected;
  }

  if (disconnectButton) {
    disconnectButton.hidden = !isConnected;
  }
  updateGreenRoomBanner();

  if (!isConnected) {
    closeStatsPanel();
    closeInputSettings();
  }
}

function normalizeMouseSensitivity(value) {
  if (value == null || value === '') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  const clamped = Math.min(MAX_MOUSE_SENSITIVITY, Math.max(MIN_MOUSE_SENSITIVITY, parsed));
  return Math.round(clamped * 10) / 10;
}

function readStoredMouseSensitivity() {
  try {
    return normalizeMouseSensitivity(localStorage.getItem(MOUSE_SENSITIVITY_STORAGE_KEY))
      ?? DEFAULT_MOUSE_SENSITIVITY;
  } catch {
    return DEFAULT_MOUSE_SENSITIVITY;
  }
}

function setMouseSensitivity(value) {
  const normalized = normalizeMouseSensitivity(value);
  if (normalized == null) {
    syncMouseSensitivityControls();
    return;
  }
  mouseSensitivity = normalized;
  syncMouseSensitivityControls();
  videoPlayer.setMouseSensitivity(mouseSensitivity);
  try {
    localStorage.setItem(MOUSE_SENSITIVITY_STORAGE_KEY, mouseSensitivity.toString());
  } catch {
    // Private browsing or storage policies can disable persistence.
  }
}

function syncMouseSensitivityControls() {
  if (mouseSensitivityRange) {
    mouseSensitivityRange.value = mouseSensitivity.toString();
  }
  if (mouseSensitivityNumber) {
    mouseSensitivityNumber.value = mouseSensitivity.toFixed(1);
  }
}

function closeStatsPanel() {
  if (!statsPanel || !statsToggle) {
    return;
  }
  statsPanel.hidden = true;
  statsToggle.classList.remove('is-active');
  statsToggle.setAttribute('aria-expanded', 'false');
}

function closeInputSettings() {
  if (!inputSettingsPanel || !inputSettingsToggle) {
    return;
  }
  inputSettingsPanel.hidden = true;
  inputSettingsToggle.classList.remove('is-active');
  inputSettingsToggle.setAttribute('aria-expanded', 'false');
}

function setStatusMessage(message) {
  if (!statusDiv) {
    return;
  }
  if (!message) {
    statusDiv.hidden = true;
    statusDiv.textContent = '';
    return;
  }
  statusDiv.hidden = false;
  statusDiv.textContent = message;
}

function showWarningIfNeeded(startupMode) {
  const warningDiv = document.getElementById("warning");
  if (startupMode == "private") {
    warningDiv.innerHTML = "<h4>Warning</h4> This sample is not working on Private Mode.";
    warningDiv.hidden = false;
  }
}

function onClickJoinButton() {
  if (join.phase === 'waiting' || join.phase === 'connecting') return onClickDisconnectButton();
  if (join.phase !== 'idle' || !admissionKind) return;
  if (admissionKind === 'cast' && admissionIdentity && !sanitizeUsername(usernameInput.value)) {
    setStatusMessage('Please enter a username to connect.');
    return;
  }
  // Keep the gesture for audio playback even when the host isn't online yet.
  videoPlayer.createPlayer(playerDiv);
  videoPlayer.startPlayback();
  return checkStudio(enter('waiting', 'Checking studio…'));
}

async function connect(state) {
  const username = sanitizeUsername(usernameInput.value);
  const signal = AbortSignal.any([state.controller.signal, AbortSignal.timeout(15000)]);
  try {
    const result = await admissionFetch('/admission/' + admissionKind, {
      signal, method: 'POST', body: JSON.stringify({ key: admissionKey, username })
    });
    if (state !== join) return;
    admissionIdentity = result.identity;
    usernameInput.value = admissionIdentity.username;
    const config = getRTCConfiguration();
    if (result.iceServers?.length) config.iceServers = [...config.iceServers, ...result.iceServers];
    const signaling = useWebSocket ? new WebSocketSignaling({ sessionToken: result.token }) : new Signaling();
    const session = renderstreaming = new RenderStreaming(signaling, config);
    const id = createConnectionId(admissionIdentity.username, admissionIdentity.profile);
    if (!videoPlayer.videoElement) {
      videoPlayer.createPlayer(playerDiv);
      videoPlayer.startPlayback();
    }
    const input = new Promise(resolve => { videoPlayer.onInputReady = resolve; });
    const frame = new Promise((resolve, reject) => {
      const interrupted = () => {
        if (renderstreaming !== session) return;
        if (join.phase === 'connected') void onClickDisconnectButton();
        else state.controller.abort(new Error('Connection interrupted.'));
      };
      signaling.addEventListener('unavailable', interrupted);
      session.onDisconnect = reason => {
        if (session !== renderstreaming) return;
        if (reason === id) onClickDisconnectButton();
        else interrupted();
      };
      session.onConnect = () => {
        if (session !== renderstreaming) return;
        prepareMediaSenders();
        // Offer program reception separately from the switchable mic and webcam.
        preferHostCodec(session.addTransceiver('video', { direction: 'recvonly' }));
        session.addTransceiver('audio', { direction: 'recvonly' });
        createInputChannel();
        createPointerLockControlChannel();
        createGreenRoomChannel();
        createVoiceUplinkChannel();
        if (webcamCheck?.checked) void startWebcam();
      };
      session.onTrackEvent = data => {
        if (session !== renderstreaming) return;
        configureVideoReceiver(data.receiver, getVideoJitterBufferTarget(window.RENDER_STREAMING_CONFIG));
        configureAudioReceiver(data.receiver, getAudioJitterBufferTarget(window.RENDER_STREAMING_CONFIG));
        videoPlayer.addTrack(data.track);
        if (data.track.kind !== 'video' || join !== state) return;
        setStatusMessage('Receiving video…');
        // Video frame callbacks wait for page rendering, which stops in a background
        // tab. A queued player may have switched away, so wait for playback instead.
        videoPlayer.videoElement.addEventListener('playing', resolve, { once: true });
      };

      session.start().then(() => {
        if (session === renderstreaming) return session.createConnection(id);
      }).catch(reject);
    });
    const deadline = new Promise((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    await Promise.race([Promise.all([frame, input]), deadline]);
    if (join !== state) return;
    enter('connected');
    videoPlayer.videoElement.focus({ preventScroll: true });
    showStatsMessage();
  } catch (error) {
    if (join !== state) return;
    if (error.denied) return disableAdmission(error);
    closeSession();
    if (state.failures >= 2) {
      enter('idle', 'Couldn’t connect. Check your network and try Join again.');
      return;
    }
    const retry = enter('waiting', 'Connection interrupted. Retrying…', state.failures + 1);
    checkAgain(retry, 1500 * retry.failures);
  }
}

// Unity answers with the first mutually supported codec. Prefer its hardware
// H.264 encoder on the show feed, retaining all browser fallbacks and RTX.
function preferHostCodec(transceiver) {
  if (!transceiver?.setCodecPreferences || !window.RTCRtpReceiver?.getCapabilities) return;
  const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs;
  const preferred = c => c.mimeType.toLowerCase() === 'video/h264' &&
    c.sdpFmtpLine?.includes('packetization-mode=1');
  if (!codecs?.some(preferred)) return;
  try {
    transceiver.setCodecPreferences([...codecs.filter(preferred), ...codecs.filter(c => !preferred(c))]);
  } catch { /* Keep browser defaults if it rejects its own capability list. */ }
}

function prepareMediaSenders() {
  if (!renderstreaming) return;
  micTransceiver ??= renderstreaming.addTransceiver('audio', { direction: 'sendonly' });
  webcamTransceiver ??= renderstreaming.addTransceiver('video', { direction: 'sendonly' });
}

function onClickDisconnectButton() {
  closeSession();
  const state = enter('idle', 'Disconnected.');
  checkAgain(state, 1500);
}

function closeSession() {
  const session = renderstreaming;
  renderstreaming = null;
  clearStatsMessage();
  resetInputChannelState();
  resetPointerLockControlChannel();
  resetGreenRoomChannel();
  resetVoiceUplinkChannel();
  videoPlayer.onInputReady = null;
  videoPlayer.deletePlayer();
  micTransceiver = null;
  // The peer owns the sender. The page's camera switch owns capture and
  // preview, including while waiting, disconnected or preparing to rejoin.
  webcamTransceiver = null;
  greenRoomAdmitted = null;
  hostMicrophoneAllowed = true;
  microphoneHoldReason = '';
  hostVoiceCleanup = '';
  clearWaitingBriefing();
  updateMicState();
  if (session) void session.stop().catch(() => {});
}

function createInputChannel() {
  if (!renderstreaming) {
    return;
  }

  const channel = renderstreaming.createDataChannel(INPUT_CHANNEL_LABEL);

  if (!channel) {
    scheduleInputChannelRecovery();
    return;
  }

  inputChannel = channel;
  bindInputChannelLifecycle(channel);
  videoPlayer.setupInput(channel);
  // A cached, pre-bridge Sender must not advertise command capture.
  if (videoPlayer.sender && 'onMainEnter' in videoPlayer.sender) videoPlayer.sender.onMainEnter = onMainEnter;
  armInputChannelOpenTimeout(channel);
}

function createPointerLockControlChannel() {
  if (!renderstreaming) {
    return;
  }

  if (pointerLockControlChannel &&
      (pointerLockControlChannel.readyState === 'open' ||
       pointerLockControlChannel.readyState === 'connecting')) {
    return;
  }

  const channel = renderstreaming.createDataChannel(POINTER_LOCK_CONTROL_CHANNEL_LABEL);
  if (!channel) {
    schedulePointerLockControlRecovery();
    return;
  }

  pointerLockControlChannel = channel;
  const onOpen = () => {
    clearPointerLockControlRecovery();
  };
  const onInterrupted = () => {
    if (channel !== pointerLockControlChannel) {
      return;
    }
    pointerLockControlChannel = null;
    videoPlayer._releaseCapturedInputs();
    videoPlayer.setApplicationPointerLock(false);
    schedulePointerLockControlRecovery();
  };
  const onMessage = event => handlePointerLockControlMessage(event.data);

  if (channel.addEventListener) {
    channel.addEventListener('open', onOpen);
    channel.addEventListener('close', onInterrupted);
    channel.addEventListener('error', onInterrupted);
    channel.addEventListener('message', onMessage);
  } else {
    channel.onopen = onOpen;
    channel.onclose = onInterrupted;
    channel.onerror = onInterrupted;
    channel.onmessage = onMessage;
  }
}

function handlePointerLockControlMessage(raw) {
  if (typeof raw !== 'string') {
    return;
  }

  try {
    const message = JSON.parse(raw);
    if (message.type === 'state') {
      videoPlayer.setApplicationPointerLock(message.active === true, message.manipulationEnabled === true,
        message.cameraDragEnabled === true);
    }
  } catch {
    // Ignore malformed state from an obsolete or mismatched Unity peer.
  }
}

function schedulePointerLockControlRecovery() {
  if (!renderstreaming || pointerLockControlRecoveryTimer != null) {
    return;
  }
  pointerLockControlRecoveryTimer = setTimeout(() => {
    pointerLockControlRecoveryTimer = null;
    createPointerLockControlChannel();
  }, INPUT_CHANNEL_RECOVERY_DELAY_MS);
}

function clearPointerLockControlRecovery() {
  if (pointerLockControlRecoveryTimer != null) {
    clearTimeout(pointerLockControlRecoveryTimer);
    pointerLockControlRecoveryTimer = null;
  }
}

function resetPointerLockControlChannel() {
  clearPointerLockControlRecovery();
  const channel = pointerLockControlChannel;
  pointerLockControlChannel = null;
  videoPlayer._releaseCapturedInputs();
  videoPlayer.setApplicationPointerLock(false);
  if (channel && channel.readyState !== 'closed') {
    channel.close();
  }
}

function bindInputChannelLifecycle(channel) {
  const onOpen = () => {
    if (channel !== inputChannel) {
      return;
    }
    clearInputChannelOpenTimeout();
    clearInputChannelRecovery();
    if (inputChannelRecovering) {
      inputChannelRecovering = false;
      setStatusMessage('');
    }
  };

  const onInterrupted = () => {
    if (channel !== inputChannel) {
      return;
    }
    director.available(false);
    scheduleInputChannelRecovery();
  };

  if (channel.addEventListener) {
    channel.addEventListener('open', onOpen);
    channel.addEventListener('close', onInterrupted);
    channel.addEventListener('error', onInterrupted);
  } else {
    channel.onopen = onOpen;
    channel.onclose = onInterrupted;
    channel.onerror = onInterrupted;
  }
}

function armInputChannelOpenTimeout(channel) {
  clearInputChannelOpenTimeout();
  inputChannelOpenTimer = setTimeout(() => {
    if (!renderstreaming) {
      return;
    }
    if (channel !== inputChannel) {
      return;
    }
    if (channel.readyState === 'open') {
      return;
    }
    scheduleInputChannelRecovery();
  }, INPUT_CHANNEL_OPEN_TIMEOUT_MS);
}

function clearInputChannelOpenTimeout() {
  if (inputChannelOpenTimer != null) {
    clearTimeout(inputChannelOpenTimer);
    inputChannelOpenTimer = null;
  }
}

function clearInputChannelRecovery() {
  if (inputChannelRecoveryTimer != null) {
    clearTimeout(inputChannelRecoveryTimer);
    inputChannelRecoveryTimer = null;
  }
}

function scheduleInputChannelRecovery() {
  if (!renderstreaming) {
    return;
  }

  clearInputChannelOpenTimeout();
  if (inputChannelRecoveryTimer != null) {
    return;
  }

  inputChannelRecovering = true;
  setStatusMessage('Input controls interrupted. Reconnecting controls...');
  inputChannelRecoveryTimer = setTimeout(() => {
    inputChannelRecoveryTimer = null;
    if (!renderstreaming) {
      return;
    }
    createInputChannel();
  }, INPUT_CHANNEL_RECOVERY_DELAY_MS);
}

function resetInputChannelState() {
  clearInputChannelOpenTimeout();
  clearInputChannelRecovery();
  inputChannelRecovering = false;
  inputChannel = null;
}

function createVoiceUplinkChannel() {
  if (!renderstreaming) {
    return;
  }
  if (voiceUplinkChannel &&
      (voiceUplinkChannel.readyState === 'open' || voiceUplinkChannel.readyState === 'connecting')) {
    return;
  }
  const channel = renderstreaming.createDataChannel(VOICE_UPLINK_CHANNEL_LABEL, {
    ordered: false,
    maxRetransmits: 0
  });
  if (!channel) {
    return;
  }
  channel.binaryType = 'arraybuffer';
  voiceUplinkChannel = channel;
  const onClosed = () => {
    if (channel !== voiceUplinkChannel) return;
    director.available(false);
    voiceUplinkChannel = null;
    if (liveMicUplink) {
      liveMicUplink.close();
      liveMicUplink = null;
      void ensureMicrophoneTrackAttached();
    }
  };
  if (channel.addEventListener) {
    channel.addEventListener('close', onClosed);
    channel.addEventListener('error', onClosed);
  } else {
    channel.onclose = onClosed;
    channel.onerror = onClosed;
  }
}

function resetVoiceUplinkChannel() {
  const channel = voiceUplinkChannel;
  voiceUplinkChannel = null;
  if (channel && channel.readyState !== 'closed') {
    try {
      channel.close();
    } catch {
      // Ignore close errors during session teardown.
    }
  }
}

// The authenticated profile can deny capture on a legacy host. It never grants
// permission. Only a fresh state on this connection can confirm a private mix.
function waitingForCrewRoute() {
  return !cameraCrew && ['zerbz', 'et', 'nipcage'].includes(admissionIdentity?.profile?.toLowerCase());
}

function commandCapable() {
  const context = liveMicOutput?.context;
  return voiceHold && mayGoLive() && !!micCheck?.checked && localAudioTrack?.readyState === 'live' &&
    !localAudioTrack.muted && !!liveMicUplink && context?.state === 'running' && Number.isInteger(context.sampleRate) &&
    context.sampleRate >= 16000 && context.sampleRate <= 96000 && voiceUplinkChannel?.readyState === 'open' &&
    greenRoomChannel?.readyState === 'open' && !inputChannelRecovering && inputChannel?.readyState === 'open' &&
    videoPlayer.sender?.onMainEnter === onMainEnter;
}

function onMainEnter(edge) {
  if (edge === 'up') {
    if (!commandCapable()) director.available(false);
    director.release();
  } else if (edge === 'cancel') director.cancel();
  else if (voiceHold && holdReady) {
    if (!commandCapable()) director.available(false);
    director.press(liveMicOutput?.context?.sampleRate);
  }
}

function changeMicRoute() {
  liveMicUplink?.changeRoute();
  // The worklet needs the original track. The fallback uses that track
  // directly, so silence it synchronously, before any async replaceTrack.
  if (localAudioTrack && !liveMicUplink)
    localAudioTrack.enabled = !director.hold && mayGoLive() && !!micCheck?.checked;
  updateMicState();
}

function sendVoiceUplinkPacket(buffer) {
  if (!liveMicUplink || !mayGoLive() || !micCheck?.checked || !localAudioTrack?.enabled) return;
  if (voiceHold) director.available(commandCapable());
  if (director.hold) {
    director.packet(buffer);
    return;
  }
  if (!voiceUplinkChannel || voiceUplinkChannel.readyState !== 'open') return;
  // Drop stale frames if the transport queue backs up rather than building latency.
  if (voiceUplinkChannel.bufferedAmount > 8192) return;
  try {
    voiceUplinkChannel.send(buffer);
  } catch {
    // Ignore transient send errors while closing.
  }
}

function createGreenRoomChannel() {
  if (!renderstreaming) {
    return;
  }

  if (greenRoomChannel &&
      (greenRoomChannel.readyState === 'open' || greenRoomChannel.readyState === 'connecting')) {
    return;
  }

  const channel = renderstreaming.createDataChannel(GREEN_ROOM_CHANNEL_LABEL);
  if (!channel) {
    scheduleGreenRoomRecovery();
    return;
  }

  greenRoomChannel = channel;
  const onOpen = () => {
    if (channel !== greenRoomChannel) {
      return;
    }
    clearGreenRoomRecovery();
    sendMicGain();
    sendWebcamState();
  };
  const onInterrupted = () => {
    if (channel !== greenRoomChannel) {
      return;
    }
    revokeGreenRoom();
    greenRoomChannel = null;
    scheduleGreenRoomRecovery();
  };
  const onMessage = event => {
    if (channel === greenRoomChannel) {
      handleGreenRoomMessage(event.data);
    }
  };

  if (channel.addEventListener) {
    channel.addEventListener('open', onOpen);
    channel.addEventListener('close', onInterrupted);
    channel.addEventListener('error', onInterrupted);
    channel.addEventListener('message', onMessage);
  } else {
    channel.onopen = onOpen;
    channel.onclose = onInterrupted;
    channel.onerror = onInterrupted;
    channel.onmessage = onMessage;
  }
}

function scheduleGreenRoomRecovery() {
  if (!renderstreaming || greenRoomRecoveryTimer != null) {
    return;
  }
  greenRoomRecoveryTimer = setTimeout(() => {
    greenRoomRecoveryTimer = null;
    createGreenRoomChannel();
  }, INPUT_CHANNEL_RECOVERY_DELAY_MS);
}

function clearGreenRoomRecovery() {
  if (greenRoomRecoveryTimer != null) {
    clearTimeout(greenRoomRecoveryTimer);
    greenRoomRecoveryTimer = null;
  }
}

function revokeGreenRoom() {
  director.available(false);
  cameraCrew = voiceDirector = voiceHold = holdReady = false;
  greenRoomAdmitted = null;
  hostMicrophoneAllowed = false;
  commandStatus = '';
  clearTimeout(commandStatusTimer);
  stopMicrophone();
  updateMicState();
}

function resetGreenRoomChannel() {
  revokeGreenRoom();
  clearGreenRoomRecovery();
  clearWaitingBriefing();
  const channel = greenRoomChannel;
  greenRoomChannel = null;
  if (channel && channel.readyState !== 'closed') {
    channel.close();
  }
}

// The wake word leaves the ordinary broadcast mic live. Never label it
// private or carry its cue across a mic, role, channel or Enter transition.
function canWake() {
  return voiceDirector && !cameraCrew && !director.hold && mayGoLive() && micCheck?.checked &&
    localAudioTrack?.readyState === 'live' && localAudioTrack.enabled && !localAudioTrack.muted;
}

function clearWake() {
  clearTimeout(wakeTimer);
  wakeTimer = null;
}

function handleGreenRoomMessage(raw) {
  if (typeof raw !== 'string') {
    return;
  }

  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return;
  }

  if (!message) return;
  if (message.type === 'director') {
    if (message.action === 'wake' && canWake()) {
      clearWake();
      const timer = setTimeout(() => {
        if (timer !== wakeTimer) return;
        wakeTimer = null;
        updateMicState();
      }, 4000);
      wakeTimer = timer;
      updateMicState();
    } else if (message.action === 'wake-clear') {
      clearWake();
      updateMicState();
    } else if (message.action === 'listen') {
      if (!commandCapable()) director.available(false);
      director.listen(message.id, message.press);
      updateMicState();
    } else if (message.action === 'cancel' && Number.isInteger(message.id)) {
      director.cancel(message.id);
    } else if (message.action === 'status' && voiceHold && typeof message.message === 'string') {
      commandStatus = message.message.slice(0, 160);
      clearTimeout(commandStatusTimer);
      commandStatusTimer = setTimeout(() => { commandStatus = ''; updateMicState(); }, 5000);
      updateMicState();
    }
    return;
  }

  if (message.type === 'briefing') {
    applyWaitingBriefing(message);
    return;
  }

  if (message.type === 'state') {
    if (typeof message.voiceCleanup === 'string') {
      hostVoiceCleanup = message.voiceCleanup;
    }
    // The host has bound its receiver. Replay switches even if our open event came first.
    sendMicGain();
    sendWebcamState();
    const admitted = message.admitted === true;
    const crew = message.cameraCrew === true;
    const micAllowed = message.microphoneAllowed === true ||
      (message.microphoneAllowed == null && !crew && admitted);
    const holdReason = message.microphoneHoldReason || '';
    voiceDirector = message.voiceDirector === true;
    if (!voiceDirector && wakeTimer !== null) updateMicState();
    voiceHold = message.voiceHold === true;
    holdReady = message.holdReady === true;
    if (!voiceHold) {
      director.available(false);
      if (commandStatus) {
        commandStatus = '';
        updateMicState();
      }
    }
    if (greenRoomAdmitted !== admitted || hostMicrophoneAllowed !== micAllowed ||
        microphoneHoldReason !== holdReason || cameraCrew !== crew) {
      void applyGreenRoomAdmission(admitted, micAllowed, holdReason, crew);
    }
  }
}

function clearWaitingBriefing() {
  waitingBriefingData = null;
  waitingBriefingDismissed = false;
  waitingBriefingRoleId = '';
  if (waitingBriefingToggle) {
    waitingBriefingToggle.hidden = true;
    waitingBriefingToggle.setAttribute('aria-expanded', 'false');
  }
  if (waitingBriefing) {
    waitingBriefing.hidden = true;
  }
}

function setBriefingTab(tab) {
  waitingBriefingTab = tab === 'story' ? 'story' : 'roles';
  const showRoles = waitingBriefingTab === 'roles';
  briefingTabRoles?.classList.toggle('is-active', showRoles);
  briefingTabStory?.classList.toggle('is-active', !showRoles);
  briefingTabRoles?.setAttribute('aria-selected', String(showRoles));
  briefingTabStory?.setAttribute('aria-selected', String(!showRoles));
  if (briefingRolesPane) briefingRolesPane.hidden = !showRoles;
  if (briefingStoryPane) briefingStoryPane.hidden = showRoles;
}

function applyWaitingBriefing(message) {
  if (!message || message.hasBriefing !== true || !Array.isArray(message.characters) || message.characters.length === 0) {
    clearWaitingBriefing();
    return;
  }

  const firstArrival = !waitingBriefingData;
  waitingBriefingData = message;
  const characters = message.characters;
  if (!characters.some(c => (c.id || c.name) === waitingBriefingRoleId)) {
    waitingBriefingRoleId = characters[0].id || characters[0].name || '';
  }

  if (briefingEpisodeTitle) {
    briefingEpisodeTitle.textContent = message.episodeTitle || 'Current episode';
  }
  if (briefingSceneMeta) {
    briefingSceneMeta.textContent = message.currentSceneNumber > 0 && message.totalScenes > 0
      ? `Scene ${message.currentSceneNumber} of ${message.totalScenes}`
      : '';
  }
  if (briefingTabRoles) {
    briefingTabRoles.textContent = characters.length > 1
      ? `Your roles (${characters.length})`
      : 'Your character';
  }
  if (waitingBriefingToggle) {
    waitingBriefingToggle.hidden = false;
    waitingBriefingToggle.textContent = characters.length > 1
      ? `Story & ${characters.length} roles`
      : 'Story & character';
  }

  renderBriefingRoles();
  renderBriefingStory();
  setBriefingTab(waitingBriefingTab);

  if (firstArrival && !waitingBriefingDismissed && waitingBriefing) {
    waitingBriefing.hidden = false;
    waitingBriefingToggle?.setAttribute('aria-expanded', 'true');
  }
}

function renderBriefingRoles() {
  if (!waitingBriefingData || !briefingRoleContent) return;
  const characters = waitingBriefingData.characters || [];
  if (briefingRoleChoices) {
    briefingRoleChoices.innerHTML = '';
    briefingRoleChoices.hidden = characters.length <= 1;
    if (characters.length > 1) {
      for (const character of characters) {
        const key = character.id || character.name || '';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'briefing-role-pill' + (key === waitingBriefingRoleId ? ' is-active' : '');
        button.textContent = character.name || 'Character';
        if (character.scenes) {
          const meta = document.createElement('span');
          meta.textContent = `· ${character.scenes}`;
          button.appendChild(meta);
        }
        button.addEventListener('click', () => {
          waitingBriefingRoleId = key;
          renderBriefingRoles();
        });
        briefingRoleChoices.appendChild(button);
      }
    }
  }

  const active = characters.find(c => (c.id || c.name) === waitingBriefingRoleId) || characters[0];
  briefingRoleContent.innerHTML = '';
  if (!active) return;

  const header = document.createElement('div');
  header.className = 'briefing-role-header';
  const nameEl = document.createElement('h3');
  nameEl.textContent = active.name || 'Character';
  header.appendChild(nameEl);
  const subParts = [active.role, active.scenes].filter(Boolean);
  if (subParts.length > 0) {
    const subEl = document.createElement('div');
    subEl.className = 'briefing-role-sub';
    subEl.textContent = subParts.join(' · ');
    header.appendChild(subEl);
  }
  briefingRoleContent.appendChild(header);

  if (active.tonightGoal) {
    const goal = document.createElement('div');
    goal.className = 'briefing-goal';
    const h = document.createElement('h4');
    h.textContent = "Tonight's goal";
    const p = document.createElement('p');
    p.textContent = active.tonightGoal;
    goal.append(h, p);
    briefingRoleContent.appendChild(goal);
  }

  appendBriefingSection(briefingRoleContent, 'Who you are', active.whoYouAre, false);
  appendBriefingSection(briefingRoleContent, 'What you want', active.whatYouWant, false);
  appendBriefingSection(briefingRoleContent, 'How you act', active.howYouAct, true);
  appendBriefingSection(briefingRoleContent, 'How you speak', active.howYouSpeak, false);
  appendBriefingSection(briefingRoleContent, 'Always', active.always, true);
  appendBriefingSection(briefingRoleContent, 'Never', active.never, true);
}

function renderBriefingStory() {
  if (!waitingBriefingData || !briefingStoryContent) return;
  briefingStoryContent.innerHTML = '';
  if (waitingBriefingData.currentBeat) {
    const nowBox = document.createElement('div');
    nowBox.className = 'briefing-goal';
    const h = document.createElement('h4');
    h.textContent = waitingBriefingData.currentSceneNumber > 0
      ? `Live now · Scene ${waitingBriefingData.currentSceneNumber}`
      : 'Live now';
    const p = document.createElement('p');
    p.textContent = waitingBriefingData.currentBeat;
    nowBox.append(h, p);
    briefingStoryContent.appendChild(nowBox);
  }

  appendBriefingSection(briefingStoryContent, 'Up next', waitingBriefingData.nextBeat, false);
  appendBriefingSection(briefingStoryContent, 'Story overview', waitingBriefingData.summary, false);

  const scenes = waitingBriefingData.scenes || [];
  if (scenes.length > 0) {
    const section = document.createElement('div');
    section.className = 'briefing-section';
    const h = document.createElement('h4');
    h.textContent = 'Scenes';
    const list = document.createElement('ol');
    list.className = 'briefing-scenes';
    for (const scene of scenes) {
      const li = document.createElement('li');
      li.className = 'briefing-scene-item'
        + (scene.current ? ' is-current' : '')
        + (scene.yours ? ' is-yours' : '');
      const head = document.createElement('div');
      head.className = 'briefing-scene-head';
      const title = document.createElement('span');
      title.textContent = `Scene ${scene.number}` + (scene.current ? ' · Live' : '');
      head.appendChild(title);
      if (scene.yours) {
        const badge = document.createElement('span');
        badge.className = 'briefing-scene-note';
        badge.textContent = 'Your scene';
        head.appendChild(badge);
      }
      const desc = document.createElement('div');
      desc.textContent = scene.description || '';
      li.append(head, desc);
      list.appendChild(li);
    }
    section.append(h, list);
    briefingStoryContent.appendChild(section);
  }
}

function appendBriefingSection(container, title, text, bulleted) {
  const cleaned = (text || '').trim();
  if (!cleaned) return;
  const section = document.createElement('div');
  section.className = 'briefing-section';
  const heading = document.createElement('h4');
  heading.textContent = title;
  section.appendChild(heading);

  const lines = cleaned.split(/\r?\n/).map(line => line.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
  if (bulleted && lines.length > 1) {
    const ul = document.createElement('ul');
    for (const line of lines) {
      const li = document.createElement('li');
      li.textContent = line;
      ul.appendChild(li);
    }
    section.appendChild(ul);
  } else {
    const p = document.createElement('p');
    p.textContent = lines.join('\n');
    section.appendChild(p);
  }
  container.appendChild(section);
}

/**
 * Admission controls microphone routing and the waiting-room banner.
 * Webcam capture and sending are independently controlled by the checkbox.
 */
async function applyGreenRoomAdmission(admitted, microphoneAllowed = admitted, holdReason = '', crew = false) {
  const previouslyAllowed = mayGoLive();
  const enableCrew = crew && !cameraCrew && !micPreferenceChanged && !micCheck?.checked;
  cameraCrew = crew;
  greenRoomAdmitted = admitted;
  hostMicrophoneAllowed = microphoneAllowed;
  microphoneHoldReason = holdReason;
  if (enableCrew) void setMicEnabled(true);
  if (admitted) clearWaitingBriefing();
  updateGreenRoomBanner();
  updateMicState();

  if (!mayGoLive()) {
    stopMicrophone();
    return;
  }

  if (!enableCrew && !previouslyAllowed && micCheck?.checked) void startMicrophone();
}

function updateGreenRoomBanner() {
  if (!greenRoomBanner) {
    return;
  }

  if (greenRoomBannerTimer != null) {
    clearTimeout(greenRoomBannerTimer);
    greenRoomBannerTimer = null;
  }

  const connected = document.body.dataset.state === 'connected';
  if (!connected) {
    greenRoomBanner.hidden = true;
    return;
  }

  if (!hostMicrophoneAllowed && (microphoneHoldReason === 'story' || microphoneHoldReason === 'host')) {
    greenRoomBanner.hidden = false;
    greenRoomBanner.classList.toggle('is-admitted', false);
    if (greenRoomTitle) greenRoomTitle.textContent = microphoneHoldReason === 'story'
      ? 'Microphone held · off scene' : 'Microphone muted by host';
    if (greenRoomDetail) greenRoomDetail.textContent = microphoneHoldReason === 'story'
      ? 'You can still hear the show. Your mic returns when you enter the scene, appear on webcam TV, or a manager unmutes you.'
      : 'You can still hear the show. A manager can release your mic; your own mute setting is preserved.';
    return;
  }
  if (!isGreenRoomGuest && greenRoomAdmitted !== false) {
    greenRoomBanner.hidden = true;
    return;
  }
  greenRoomBanner.hidden = false;
  greenRoomBanner.classList.toggle('is-admitted', greenRoomAdmitted);

  if (!greenRoomAdmitted) {
    if (greenRoomTitle) {
      greenRoomTitle.textContent = 'You are in the green room';
    }
    if (greenRoomDetail) {
      greenRoomDetail.textContent =
        'You can see and hear the show. Your microphone is off while you wait. '
        + 'If enabled, your webcam is being sent to the host. A cast member will bring you in.';
    }
    return;
  }

  if (greenRoomTitle) {
    greenRoomTitle.textContent = 'You are in';
  }
  if (greenRoomDetail) {
    const micWanted = !!(micCheck && micCheck.checked);
    greenRoomDetail.textContent = micWanted
      ? 'Your microphone is now live.'
      : 'Your microphone is still off - turn it on when you are ready.';
  }

  greenRoomBannerTimer = setTimeout(() => {
    greenRoomBannerTimer = null;
    greenRoomBanner.hidden = true;
  }, GREEN_ROOM_ADMITTED_BANNER_MS);
}

async function requestMicrophonePermission() {
  if (!navigator.mediaDevices?.getUserMedia) return;

  let permission;
  try {
    permission = await navigator.permissions?.query({ name: 'microphone' });
  } catch {
    // Some browsers support capture but cannot query microphone permission.
  }
  if (permission && permission.state !== 'prompt') return permission.state === 'granted';

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach(track => track.stop());
  return true;
}

async function setupMicrophoneInput() {
  microphonePermissionRequest = requestMicrophonePermission();
  let allowed = false;
  try {
    allowed = await microphonePermissionRequest;
  } catch (error) {
    console.debug('Microphone permission on page load:', error);
  } finally {
    microphonePermissionRequest = null;
  }
  // Permission can expose device names. Populate the picker without holding up Join.
  try {
    await setupAudioInputSelect();
  } catch (error) {
    console.warn('Could not list microphones:', error);
  }
  return allowed;
}

function setupAudioInputSelect() {
  return populateInputs(audioSelect, 'audioinput', 'microphone');
}

function setupVideoInputSelect() {
  return populateInputs(videoSelect, 'videoinput', 'camera');
}

async function populateInputs(select, kind, name) {
  if (!select || !navigator.mediaDevices?.enumerateDevices) return;

  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === kind);
  const selected = select.value;
  // Some browsers expose a named default alias. Otherwise leave device choice
  // to the browser, even when it lists a physical device first.
  const preferred = devices.find(device => device.deviceId === 'default');
  select.replaceChildren(new Option(preferred?.label || `Default ${name}`, preferred?.deviceId || ''));
  for (const device of devices) {
    if (!device.deviceId || device.deviceId === 'default') continue;
    select.add(new Option(device.label || `${name} ${select.length}`, device.deviceId));
  }
  if (selected && devices.some(device => device.deviceId === selected)) select.value = selected;
  else if (kind === 'audioinput' && selected && selected !== 'default') {
    select.dispatchEvent(new Event('change'));
  }
}

function updateWebcamState() {
  if (webcamToggleButton) {
    const enabled = !!webcamCheck?.checked;
    const label = enabled ? 'Disable webcam' : 'Enable webcam';
    webcamToggleButton.classList.toggle('is-disabled', !enabled);
    webcamToggleButton.setAttribute('aria-pressed', String(enabled));
    webcamToggleButton.setAttribute('aria-label', label);
    webcamToggleButton.title = label;
  }
  if (webcamStateLabel && webcamCheck) {
    const settings = localVideoTrack && localVideoTrack.readyState === 'live'
      ? localVideoTrack.getSettings?.()
      : null;
    const resolution = settings && settings.width && settings.height
      ? ` · ${settings.width}×${settings.height}`
      : '';
    webcamStateLabel.textContent = webcamCheck.checked ? `Enabled${resolution}` : 'Disabled';
  }
  if (videoSelect) {
    videoSelect.disabled = false;
  }
  if (webcamPreview && webcamPreviewPlaceholder) {
    const wrapper = webcamPreview.closest('.webcam-preview');
    if (wrapper) {
      const active = !!(webcamCheck?.checked && localVideoTrack);
      wrapper.classList.toggle('is-active', active);
      wrapper.querySelector('.preview-state').textContent = active ? 'Camera on' : 'Camera off';
    }
  }
}

let localAudioRawStream = null;
let localAudioTrack = null;

function buildMicrophoneOutput(stream, options) {
  return createMicrophoneOutput(stream, micSettings.values(), micSettings.report, options);
}

function sendMicGain(volume = micSettings.values().volume) {
  if (!greenRoomChannel || greenRoomChannel.readyState !== 'open') return;
  const clamped = Number.isFinite(volume) ? Math.min(2, Math.max(0, volume)) : 1;
  greenRoomChannel.send(`mic-gain:${clamped.toFixed(2)}`);
}

async function startMicrophone() {
  if (microphoneStartPromise) return microphoneStartPromise;
  const pending = startMicrophoneInternal(microphoneCaptureGeneration);
  microphoneStartPromise = pending;
  try { await pending; }
  finally { if (microphoneStartPromise === pending) microphoneStartPromise = null; }
}

async function openMicrophoneStream() {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() ?? {};
  const preferences = {
    echoCancellation: supported.echoCancellation ? true : undefined,
    noiseSuppression: supported.noiseSuppression ? false : undefined,
    autoGainControl: supported.autoGainControl ? false : undefined,
    channelCount: supported.channelCount ? 1 : undefined,
    sampleRate: supported.sampleRate ? 48000 : undefined,
    sampleSize: supported.sampleSize ? 16 : undefined
  };
  const deviceId = audioSelect?.value;
  // Without an alias, quality preferences could favor a different microphone.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: deviceId ? { deviceId: { exact: deviceId }, ...preferences } : true
  });
  if (!deviceId) {
    try {
      await stream.getAudioTracks()[0]?.applyConstraints?.(preferences);
    } catch (error) {
      console.warn('Could not apply microphone preferences.', error);
    }
  }
  void setupAudioInputSelect().catch(error => console.warn('Could not list microphones:', error));
  return stream;
}

async function startMicrophoneInternal(generation) {
  if (!renderstreaming || !mayGoLive() || !micCheck?.checked) {
    return;
  }

  if (localAudioTrack && localAudioTrack.readyState === 'live') {
    localAudioTrack.enabled = !!liveMicUplink || !director.hold;
    liveMicUplink?.setActive(true);
    await ensureMicrophoneTrackAttached();
    return;
  }

  let capturedStream;
  try {
    if (microphonePermissionRequest) {
      await microphonePermissionRequest;
      if (generation !== microphoneCaptureGeneration || !renderstreaming || !mayGoLive() || !micCheck?.checked) return;
    }
    capturedStream = await openMicrophoneStream();
  } catch (err) {
    if (generation !== microphoneCaptureGeneration) return;
    setStatusMessage(`Microphone error: ${err.message || err}`);
    micCheck.checked = false;
    updateMicState();
    return;
  }

  if (generation !== microphoneCaptureGeneration || !renderstreaming || !mayGoLive() || !micCheck?.checked) {
    capturedStream.getTracks().forEach(track => track.stop());
    return;
  }
  localAudioRawStream = capturedStream;
  const rawTrack = capturedStream.getAudioTracks()[0];
  if (!rawTrack) {
    stopMicrophone();
    return;
  }

  try {
    if (audioToolsSupported) {
      liveMicOutput = buildMicrophoneOutput(capturedStream, { destination: false });
      await liveMicOutput.start();
      if (generation !== microphoneCaptureGeneration) return;
      if (!micCheck.checked || !mayGoLive()) {
        stopMicrophone();
        return;
      }
      stopLiveMicMeter?.();
      stopLiveMicMeter = attachLevelMeter(liveMicOutput.signal, liveMicOutput.context, micLevel, micLevelReadout);
      if (voiceUplinkChannel && typeof attachMicUplink === 'function') {
        try {
          const uplink = await attachMicUplink(liveMicOutput.signal, liveMicOutput.context, sendVoiceUplinkPacket, {
            generation: ((++voiceUplinkGeneration) & 0xffff) || 1,
            frames: 128,
            failed: () => {
              if (generation !== microphoneCaptureGeneration) return;
              director.available(false);
              liveMicUplink?.close();
              liveMicUplink = null;
              void ensureMicrophoneTrackAttached();
            }
          });
          if (generation !== microphoneCaptureGeneration || !micCheck.checked || !mayGoLive()) {
            uplink?.close();
            if (generation === microphoneCaptureGeneration) stopMicrophone();
            return;
          }
          if (!voiceUplinkChannel || typeof uplink?.changeRoute !== 'function') uplink?.close();
          else liveMicUplink = uplink;
        } catch (err) {
          console.warn('Low-latency voice uplink unavailable; falling back to WebRTC audio track.', err);
        }
      }
    }
    localAudioTrack = rawTrack;
    const captureLost = () => {
      if (generation !== microphoneCaptureGeneration) return;
      director.available(false);
      clearWake();
      updateMicState();
    };
    rawTrack.addEventListener?.('ended', captureLost);
    rawTrack.addEventListener?.('mute', captureLost);
    liveMicOutput?.context?.addEventListener('statechange', () => {
      if (liveMicOutput?.context?.state !== 'running') captureLost();
    });
    sendMicGain();
    await ensureMicrophoneTrackAttached();
  } catch (err) {
    if (generation !== microphoneCaptureGeneration) return;
    setStatusMessage(`Microphone send error: ${err.message || err}`);
    micCheck.checked = false;
    updateMicState();
    stopMicrophone();
  }
}

async function ensureMicrophoneTrackAttached() {
  // The last gate before anything of the guest's reaches the wire. Every caller checks first; this
  // is here so that no future one has to be trusted to.
  if (!renderstreaming || !localAudioTrack || !mayGoLive() || !micCheck?.checked) {
    return;
  }

  prepareMediaSenders();
  if (liveMicUplink) {
    await micTransceiver.sender.replaceTrack(null);
    return;
  }
  localAudioTrack.enabled = !director.hold;
  await micTransceiver.sender.replaceTrack(localAudioTrack);
}

function stopMicrophone() {
  director.available(false);
  if (wakeTimer !== null) {
    clearWake();
    updateMicState();
  }
  microphoneCaptureGeneration++;
  microphoneStartPromise = null;
  if (micTransceiver && micTransceiver.sender) {
    micTransceiver.sender.replaceTrack(null).catch(() => {});
  }

  liveMicUplink?.close();
  liveMicUplink = null;
  stopLiveMicMeter?.();
  stopLiveMicMeter = null;
  liveMicOutput?.close();
  liveMicOutput = null;
  localAudioTrack = null;
  if (localAudioRawStream) {
    localAudioRawStream.getTracks().forEach(track => track.stop());
    localAudioRawStream = null;
  }
}

function updateMicState() {
  const wanted = !!(micCheck && micCheck.checked);
  const pendingCrew = waitingForCrewRoute();
  const live = wanted && mayGoLive() && !director.hold;
  const privateState = director.hold?.phase === 'recording' ? 'PRIVATE transcription · Listening'
    : director.hold?.phase === 'pending' ? 'PRIVATE · Buffering locally'
      : director.hold ? 'Voice unavailable · Release Enter' : '';
  const room = pendingCrew ? 'Mic off · Awaiting private route'
    : cameraCrew ? (live ? 'Crew only' : 'Crew only · Mic off') : '';
  if (micRouteLabel) {
    if (wakeTimer !== null && !canWake()) clearWake();
    const waking = wakeTimer !== null;
    micRouteLabel.classList.toggle('is-on-air', waking);
    micRouteLabel.textContent = waking ? 'Computer · Listening · On air'
      : privateState || [room, voiceHold && commandStatus].filter(Boolean).join(' · ');
    micRouteLabel.hidden = !micRouteLabel.textContent;
  }
  if (micCheck) micCheck.disabled = pendingCrew;

  if (micStateLabel && micCheck) {
    micStateLabel.textContent = privateState || (pendingCrew || (cameraCrew && live) ? room : wanted
      ? (live ? 'Enabled' : microphoneHoldReason === 'story' ? 'Held · off scene'
        : microphoneHoldReason === 'host' ? 'Muted by host' : 'On when admitted')
      : 'Disabled');
  }
  if (audioSelect) {
    audioSelect.disabled = false;
  }

  if (micToggleButton) {
    // Muted is the loud state: a guest needs to be able to tell at a glance that the room cannot
    // hear them, and waiting in the green room is a kind of muted they did not choose - so it reads
    // as muted, in its own colour.
    micToggleButton.disabled = pendingCrew;
    micToggleButton.classList.toggle('is-muted', !live);
    micToggleButton.classList.toggle('is-held', wanted && !live);
    micToggleButton.setAttribute('aria-pressed', (!live).toString());

    // Still live while a guest waits: what it sets then is what happens the moment they are let in.
    const hostHold = microphoneHoldReason === 'story' ? 'Your microphone is held while you are off scene'
      : microphoneHoldReason === 'host' ? 'Your microphone is muted by the host'
        : 'Your microphone will go live when a cast member brings you in';
    const label = pendingCrew ? room : mayGoLive()
      ? (wanted ? 'Mute microphone' : 'Unmute microphone')
      : (wanted
        ? `${hostHold} - click to stay muted after release`
        : `${hostHold} - click to enable after release`);
    micToggleButton.setAttribute('aria-label', label);
    micToggleButton.title = label;
  }
}

/**
 * Whether this page may put a microphone on the wire at all. False for the whole of a guest's stay
 * in the green room - not a mute, but a microphone that was never opened.
 */
function mayGoLive() {
  return !waitingForCrewRoute() && (greenRoomAdmitted ?? (!renderstreaming && !isGreenRoomGuest)) &&
    hostMicrophoneAllowed;
}

/**
 * The one way the microphone changes, for both the settings toggle and the quick button in the
 * connected toolbar. They are two views of a single piece of state, so neither may set it alone.
 */
async function setMicEnabled(enabled) {
  if (!micCheck) {
    return;
  }

  if (waitingForCrewRoute()) enabled = false;
  if (!enabled) localMicPreview?.stop();
  micCheck.checked = enabled;
  updateMicState();

  if (!mayGoLive()) {
    return;
  }

  if (enabled) {
    await startMicrophone();
    return;
  }

  if (microphoneStartPromise && !localAudioTrack) {
    stopMicrophone();
  } else if (localAudioTrack) {
    localAudioTrack.enabled = false;
    director.available(false);
    liveMicUplink?.setActive(false);
  }
}

async function startWebcam() {
  if (webcamStartPromise) {
    return webcamStartPromise;
  }

  const pending = startWebcamInternal(webcamCaptureGeneration);
  webcamStartPromise = pending;
  try {
    await pending;
  } finally {
    if (webcamStartPromise === pending) webcamStartPromise = null;
  }
}

async function startWebcamInternal(generation) {

  if (localVideoTrack && localVideoTrack.readyState === 'live') {
    localVideoTrack.enabled = true;
    updateWebcamState();
    await ensureWebcamTrackAttached();
    return;
  }

  // Negotiate resolution on the chosen track below, after device selection.
  const deviceId = videoSelect?.value;
  const constraints = { video: deviceId ? { deviceId: { exact: deviceId } } : true };

  let capturedStream;
  try {
    capturedStream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    if (generation !== webcamCaptureGeneration) return;
    setStatusMessage(`Webcam error: ${err.message || err}`);
    if (webcamCheck) {
      webcamCheck.checked = false;
    }
    updateWebcamState();
    return;
  }

  // The checkbox can be cleared while the browser permission prompt is open.
  if (generation !== webcamCaptureGeneration || !webcamCheck?.checked) {
    capturedStream.getTracks().forEach(track => track.stop());
    updateWebcamState();
    return;
  }
  localVideoStream = capturedStream;
  localVideoTrack = localVideoStream.getVideoTracks()[0];
  if (!localVideoTrack) {
    return;
  }

  const capturedTrack = localVideoTrack;
  capturedTrack.addEventListener?.('ended', () => {
    if (localVideoTrack === capturedTrack) void setWebcamEnabled(false);
  }, { once: true });
  void setupVideoInputSelect().catch(error => console.warn('Could not list cameras:', error));
  await requestHighestWebcamResolution(capturedTrack);
  if (localVideoTrack !== capturedTrack || !webcamCheck?.checked) return;
  capturedTrack.contentHint = 'detail';

  if (webcamPreview) {
    webcamPreview.srcObject = localVideoStream;
    webcamPreview.play?.().catch(() => {});
  }
  updateWebcamState();
  await ensureWebcamTrackAttached();
}

async function requestHighestWebcamResolution(track) {
  if (typeof track?.applyConstraints !== 'function') {
    return;
  }

  const capabilities = track.getCapabilities?.() ?? {};
  const maxWidth = Number.isFinite(capabilities.width?.max) ? capabilities.width.max : 0;
  const maxHeight = Number.isFinite(capabilities.height?.max) ? capabilities.height.max : 0;

  const maxFrameRate = Number.isFinite(capabilities.frameRate?.max)
    ? Math.min(capabilities.frameRate.max, 30)
    : 30;
  const resolutions = !maxWidth || !maxHeight ? [] : [
    [maxWidth, maxHeight],
    [3840, 2160],
    [2560, 1440],
    [1920, 1080],
    [1600, 1200],
    [1280, 720]
  ]
    .filter(([width, height]) => width <= maxWidth && height <= maxHeight)
    .filter(([width, height], index, values) =>
      values.findIndex(candidate => candidate[0] === width && candidate[1] === height) === index)
    .sort((a, b) => (b[0] * b[1]) - (a[0] * a[1]));

  for (const [width, height] of resolutions) {
    try {
      await track.applyConstraints({
        width: { exact: width },
        height: { exact: height },
        frameRate: { ideal: maxFrameRate }
      });
      const settings = track.getSettings?.() || {};
      console.info(`Webcam negotiated at ${settings.width || width}×${settings.height || height}.`);
      return;
    } catch {
      // The device can advertise independent maxima that are not a supported pair.
      // Continue through common resolutions from highest to lowest.
    }
  }

  try {
    await track.applyConstraints({
      width: { ideal: maxWidth || 3840 },
      height: { ideal: maxHeight || 2160 },
      frameRate: { ideal: maxFrameRate }
    });
  } catch (error) {
    console.warn('Could not apply the webcam maximum-resolution preference.', error);
  }
}

async function configureWebcamSender(sender) {
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
    return;
  }

  const settings = localVideoTrack?.getSettings?.() || {};
  const pixels = (settings.width || 1920) * (settings.height || 1080);
  const maxBitrate = pixels >= 3840 * 2160 ? 20000000 : pixels >= 1920 * 1080 ? 8000000 : 4000000;
  const parameters = sender.getParameters();
  parameters.degradationPreference = 'maintain-resolution';
  for (const encoding of parameters.encodings || []) {
    encoding.maxBitrate = Math.max(encoding.maxBitrate || 0, maxBitrate);
    encoding.scaleResolutionDownBy = 1;
  }

  try {
    await sender.setParameters(parameters);
  } catch (error) {
    console.warn('Could not apply the webcam high-resolution sender preference.', error);
  }
}

async function ensureWebcamTrackAttached() {
  // Sending a webcam is the joiner's choice; the host owns its presentation.
  // Permission can resolve before the next peer has negotiated a sender.
  // Its onConnect will attach the live preview track when ready.
  if (!webcamTransceiver || !localVideoTrack) return;
  const sender = webcamTransceiver.sender;
  const track = localVideoTrack;
  await sender.replaceTrack(track);
  if (track !== localVideoTrack || sender !== webcamTransceiver?.sender) return;
  sendWebcamState();
  await configureWebcamSender(sender);
}

function sendWebcamState() {
  if (greenRoomChannel?.readyState !== 'open') return;
  const sending = webcamCheck?.checked && localVideoTrack?.readyState === 'live'
    && webcamTransceiver?.sender.track === localVideoTrack;
  greenRoomChannel.send(sending ? 'webcam-on' : 'webcam-off');
}

function stopWebcam() {
  webcamCaptureGeneration++;
  webcamStartPromise = null;
  if (localVideoTrack) {
    localVideoTrack.stop();
    localVideoTrack = null;
  }
  sendWebcamState();
  if (webcamTransceiver && webcamTransceiver.sender) {
    webcamTransceiver.sender.replaceTrack(null).catch(() => {});
  }
  localVideoStream = null;
  if (webcamPreview) {
    webcamPreview.srcObject = null;
  }
  updateWebcamState();
}

if (micCheck) {
  micCheck.addEventListener('change', async () => {
    micPreferenceChanged = true;
    await setMicEnabled(micCheck.checked);
    if (canPreviewMic()) void localMicPreview?.start();
  });
}

if (micToggleButton) {
  micToggleButton.addEventListener('click', async () => {
    micPreferenceChanged = true;
    await setMicEnabled(!(micCheck && micCheck.checked));
  });
}

if (audioSelect) {
  audioSelect.addEventListener('change', async () => {
    localMicPreview?.stop();
    // Retire the old device even while muted; unmuting must use the newly selected input.
    stopMicrophone();
    micSettings.restore();
    if (canPreviewMic()) void localMicPreview?.start();
    if (micCheck?.checked && mayGoLive()) {
      await startMicrophone();
    }
  });
}

if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
  navigator.mediaDevices.addEventListener('devicechange', () => {
    void setupAudioInputSelect();
    void setupVideoInputSelect();
  });
}

function createConnectionId(username, profile) {
  const base = username || 'guest';
  const identityProfile = profile || 'guest';
  if (window.crypto && window.crypto.randomUUID) {
    return `${base}~${identityProfile}~${window.crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).slice(2);
  return `${base}~${identityProfile}~${rand}`;
}

function sanitizeUsername(value) {
  return (value || '').trim().toLowerCase().replace(/[^a-z]/g, '');
}

async function setupAdmission(signal) {
  const result = await admissionFetch(isGreenRoomGuest ? '/admission/guest/preview' : '/admission/cast', {
    signal, method: 'POST', body: JSON.stringify({ key: admissionKey, preview: true })
  });
  if (signal?.aborted) return;
  admissionIdentity = result.identity;
  usernameInput.value = sanitizeUsername(result.identity.username);
  usernameInput.readOnly = isGreenRoomGuest || join.phase !== 'idle';
  if (!isGreenRoomGuest && !micPreferenceChanged) {
    await setMicEnabled(!waitingForCrewRoute() && result.identity.microphoneEnabledByDefault !== false);
  }
  if (canPreviewMic()) void localMicPreview?.start();
  // Initialize Chromium's WebRTC engine once, before the click. No offer,
  // device capture or network candidates are needed for this warm-up.
  if (window.requestIdleCallback && window.RTCPeerConnection) {
    window.requestIdleCallback(() => {
      if (join.phase !== 'idle') return;
      try { new RTCPeerConnection({ iceServers: [] }).close(); } catch { /* real join reports failure */ }
    });
  }
}

async function admissionFetch(path, init = {}) {
  const baseUrl = (window.RENDER_STREAMING_CONFIG?.signalingBaseUrl || window.location.origin).replace(/\/$/, '');
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const payload = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(payload.error || 'Access could not be verified.'), { denied: response.status === 403 });
  }
  return payload;
}

function disableAdmission(error) {
  admissionKind = null;
  admissionKey = '';
  closeSession();
  void setWebcamEnabled(false);
  enter('invalid', error instanceof Error ? error.message : String(error));
}

/** @type {RTCStatsReport} */
let lastStats;
/** @type {number} */
let intervalId;

function escapeStatsHtml(text) {
  return String(text).replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
}

function showStatsMessage() {
  intervalId = setInterval(async () => {
    const session = renderstreaming;
    if (session == null) {
      return;
    }

    const stats = await session.getStats();
    if (session !== renderstreaming || stats == null) {
      return;
    }

    const array = createDisplayStringArray(stats, lastStats, videoPlayer.audioElement, {
      cleanup: hostVoiceCleanup
    });
    if (array.length && statsDiv) {
      statsDiv.innerHTML = array.map(escapeStatsHtml).join('<br>');
    }
    lastStats = stats;
  }, 1000);
}

function clearStatsMessage() {
  if (intervalId) {
    clearInterval(intervalId);
  }
  lastStats = null;
  intervalId = null;
  if (statsDiv) {
    statsDiv.innerHTML = '';
  }
  if (statsPanel) {
    statsPanel.hidden = true;
  }
  if (statsToggle) {
    statsToggle.classList.remove('is-active');
    statsToggle.setAttribute('aria-expanded', 'false');
  }
}
