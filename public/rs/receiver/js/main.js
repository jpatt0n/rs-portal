import { getServerConfig, getRTCConfiguration, getRNNoiseConfiguration } from "../../js/config.js";
import { createDisplayStringArray } from "../../js/stats.js";
import { VideoPlayer } from "../../js/videoplayer.js";
import { RenderStreaming } from "../../module/renderstreaming.js";
import { Signaling, WebSocketSignaling } from "../../module/signaling.js";
import { attachLevelMeter, installMicPreview } from "./mic-check.js";
import { createMicrophoneOutput } from "./microphone-output.js";
import { installLatencyProbe } from "../../js/latencyprobe.js";
import { configureVideoReceiver, getVideoJitterBufferTarget } from "../../js/receiverlatency.js";

/** @type {RenderStreaming} */
let renderstreaming;
/** @type {boolean} */
let useWebSocket;
/** @type {boolean} */
let isTearingDown = false;
/** @type {'cast'|'guest'|null} */
let admissionKind = null;
/** @type {string} */
let admissionKey = '';
/** @type {{username:string, profile:string, kind:string, microphoneEnabledByDefault?:boolean}|null} */
let admissionIdentity = null;
/** @type {string} */
let admissionToken = '';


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
const micGainValue = document.getElementById('micGainValue');
const micLevel = document.getElementById('micLevel');
const micLevelReadout = document.getElementById('micLevelReadout');
const hearMic = document.getElementById('hearMic');
const MIC_GAIN_STORAGE_KEY = 'lawgiven.micGain';
const audioToolsSupported = typeof window.AudioContext === 'function';
const micVolume = () => micGain && audioToolsSupported ? Number(micGain.value) / 100 : 1;
let liveMicOutput = null;
let stopLiveMicMeter = null;
let waitingBriefingData = null;
let waitingBriefingDismissed = false;
let waitingBriefingTab = 'roles';
let waitingBriefingRoleId = '';

function restoreMicGain() {
  if (!micGain) return;
  try {
    const raw = window.localStorage.getItem(MIC_GAIN_STORAGE_KEY);
    if (raw !== null && raw !== '') {
      const saved = Number(raw);
      if (Number.isFinite(saved) && saved >= 0 && saved <= 200) {
        micGain.value = String(Math.round(saved / 5) * 5);
      }
    }
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  const label = micGain.value + '%';
  if (micGainValue) micGainValue.value = label;
  micGain.setAttribute('aria-valuetext', label);
}

restoreMicGain();

const localMicPreview = hearMic && audioToolsSupported ? installMicPreview({
  listen: hearMic,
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
micGain?.addEventListener('input', () => {
  const volume = micVolume();
  const label = micGain.value + '%';
  if (micGainValue) micGainValue.value = label;
  micGain.setAttribute('aria-valuetext', label);
  try {
    window.localStorage.setItem(MIC_GAIN_STORAGE_KEY, micGain.value);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  localMicPreview?.setVolume(volume);
  liveMicOutput?.setVolume(volume);
});
const videoPlayer = new VideoPlayer();
if (new URLSearchParams(window.location.search).has('latencyProbe')) {
  installLatencyProbe(videoPlayer, connectedTools,
    () => renderstreaming?._peer?.pc.getReceivers() ?? []);
}
const INPUT_CHANNEL_LABEL = "input";
const POINTER_LOCK_CONTROL_CHANNEL_LABEL = "pointer-lock-control";
const GREEN_ROOM_CHANNEL_LABEL = "green-room";
const GREEN_ROOM_ADMITTED_BANNER_MS = 6000;
const INPUT_CHANNEL_OPEN_TIMEOUT_MS = 10000;
const INPUT_CHANNEL_RECOVERY_DELAY_MS = 1500;
const MEDIA_START_TIMEOUT_MS = 10000;
const MEDIA_RECONNECT_DELAY_MS = 1000;
const MAX_MEDIA_RECONNECT_ATTEMPTS = 3;
const MICROPHONE_START_DELAY_MS = 500;
const MOUSE_SENSITIVITY_STORAGE_KEY = 'lawgiven.mouseSensitivity';
const MIN_MOUSE_SENSITIVITY = 0.1;
const MAX_MOUSE_SENSITIVITY = 4;
const DEFAULT_MOUSE_SENSITIVITY = 1;
let inputChannel = null;
let pointerLockControlChannel = null;
let pointerLockControlRecoveryTimer = null;
let greenRoomChannel = null;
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
let inputChannelOpenTimer = null;
let inputChannelRecoveryTimer = null;
let inputChannelRecovering = false;
let mediaStartTimer = null;
let mediaReconnectAttempts = 0;
let microphoneStartTimer = null;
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

window.addEventListener('beforeunload', async () => {
  if (!renderstreaming)
    return;
  await renderstreaming.stop();
}, true);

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

for (const control of [mouseSensitivityRange, mouseSensitivityNumber, micGain]) {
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

async function setup() {
  setUiState('ready');
  const initialMicAccess = setupMicrophoneInput();
  let res;
  try {
    res = await getServerConfig();
  } catch {
    disableAdmission(new Error('The studio is unavailable. Refresh to reconnect.'));
    return;
  }
  useWebSocket = res.useWebSocket;
  showWarningIfNeeded(res.startupMode);
  await setupVideoInputSelect();
  restoreUsername();
  await setupAdmission();
  void initialMicAccess.then(allowed => {
    if (!canPreviewMic()) return;
    if (allowed) void localMicPreview?.start();
    else localMicPreview?.stop('Allow microphone access in your browser to see the level.');
  });
  updateMicState();
  updateWebcamState();
  syncMouseSensitivityControls();
  videoPlayer.setMouseSensitivity(mouseSensitivity);
}

function canPreviewMic() {
  return admissionIdentity && micCheck?.checked && hearMic?.isConnected
    && (document.body.dataset.state === 'ready' || document.body.dataset.state === 'disconnected');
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

async function onClickJoinButton() {
  const username = sanitizeUsername(usernameInput.value);
  if (admissionKind === 'cast' && !username) {
    setStatusMessage('Please enter a username to connect.');
    return;
  }
  if (admissionKind === 'cast') {
    usernameInput.value = username;
    saveUsername(username);
  }
  joinButton.disabled = true;
  mediaReconnectAttempts = 0;
  setStatusMessage('');

  setUiState('connecting');
  preparePlayerForJoin();

  try {
    if (admissionKind === 'cast') {
      const result = await admissionFetch('/admission/cast', {
        method: 'POST',
        body: JSON.stringify({ key: admissionKey, username }),
      });
      admissionIdentity = result.identity;
      admissionToken = result.token;
    } else if (admissionKind === 'guest') {
      // The green room is inside the show now: this session connects them straight away, and Unity
      // holds them off air rather than the signaling host holding them outside.
      setStatusMessage('Entering the green room...');
      const result = await admissionFetch('/admission/guest', {
        method: 'POST',
        body: JSON.stringify({ key: admissionKey }),
      });
      admissionIdentity = result.identity;
      admissionToken = result.token;
      usernameInput.value = sanitizeUsername(result.identity.username);
    } else {
      throw new Error('A valid cast or guest access link is required.');
    }

    setStatusMessage(isGreenRoomGuest ? 'Entering the green room...' : 'Connecting...');
    await setupRenderStreaming();
  } catch (error) {
    setUiState('ready');
    joinButton.disabled = false;
    if (admissionKind === 'guest') {
      joinButton.textContent = 'Enter green room';
    }
    setStatusMessage(error instanceof Error ? error.message : String(error));
  }
}

function preparePlayerForJoin() {
  videoPlayer.createPlayer(playerDiv);
  // Call play() while the Join click still carries browser user activation.
  // Waiting for loadedmetadata is too late for streams that include audio.
  videoPlayer.startPlayback();
  if (webcamCheck && webcamCheck.checked) {
    void startWebcam();
  }
}

async function onClickDisconnectButton() {
  await teardownConnection('Disconnected.');
}

async function setupRenderStreaming() {
  if (!admissionToken || !admissionIdentity) {
    throw new Error('Admission was not completed.');
  }
  window.RENDER_STREAMING_CONFIG = window.RENDER_STREAMING_CONFIG || {};
  window.RENDER_STREAMING_CONFIG.sessionToken = admissionToken;

  const signaling = useWebSocket ? new WebSocketSignaling() : new Signaling();
  const config = getRTCConfiguration();
  renderstreaming = new RenderStreaming(signaling, config);
  renderstreaming.onConnect = onConnect;
  renderstreaming.onDisconnect = onDisconnect;
  renderstreaming.onTrackEvent = onRemoteTrack;

  await renderstreaming.start();
  const connectionId = createConnectionId(admissionIdentity.username, admissionIdentity.profile);
  await renderstreaming.createConnection(connectionId);
  armMediaStartTimeout();
}

function onRemoteTrack(data) {
  configureVideoReceiver(data.receiver, getVideoJitterBufferTarget(window.RENDER_STREAMING_CONFIG));
  videoPlayer.addTrack(data.track);
  if (data.track && data.track.kind === 'video') {
    clearMediaStartTimeout();
    mediaReconnectAttempts = 0;
    setStatusMessage('');
    scheduleMicrophoneStart();
  }
}

async function onConnect() {
  prepareMediaSenders();
  createInputChannel();
  createPointerLockControlChannel();
  createGreenRoomChannel();
  if (webcamCheck && webcamCheck.checked) {
    await startWebcam();
  }
  if (mediaReconnectAttempts === 0) {
    setStatusMessage('');
  }
  setUiState('connected');
  showStatsMessage();
}

function prepareMediaSenders() {
  if (!renderstreaming) return;
  // Negotiate both uplinks on connection, even when capture is off. Enabling a device
  // later replaces a track on the established receiver instead of adding a new m-line.
  micTransceiver ??= renderstreaming.addTransceiver('audio', { direction: 'sendonly' });
  webcamTransceiver ??= renderstreaming.addTransceiver('video', { direction: 'sendonly' });
}

async function onDisconnect(connectionId) {
  const display = typeof connectionId === 'string' ? connectionId : 'session';
  const message = display.startsWith('Receive disconnect message') ? 'Disconnected.' : `Disconnected from ${display}.`;
  await teardownConnection(message);
}

async function teardownConnection(message, showReady = true) {
  if (isTearingDown) {
    return;
  }
  isTearingDown = true;
  clearStatsMessage();
  clearMediaStartTimeout();
  clearMicrophoneStart();
  setStatusMessage(message || '');

  if (renderstreaming) {
    await renderstreaming.stop();
    renderstreaming = null;
  }

  resetInputChannelState();
  resetPointerLockControlChannel();
  resetGreenRoomChannel();
  videoPlayer.deletePlayer();
  stopMicrophone();
  stopWebcam();
  micTransceiver = null;
  webcamTransceiver = null;
  // Admission does not survive the connection that carried it. A guest who reconnects arrives in
  // the green room again, which is also what Unity does with them.
  greenRoomAdmitted = null;
  hostMicrophoneAllowed = true;
  microphoneHoldReason = '';
  clearWaitingBriefing();
  updateGreenRoomBanner();
  updateMicState();
  if (showReady) {
    setUiState('ready');
    joinButton.disabled = admissionKind == null;
    if (admissionKind === 'guest') {
      joinButton.textContent = 'Enter green room';
    }
  }
  isTearingDown = false;
}

function armMediaStartTimeout() {
  clearMediaStartTimeout();
  mediaStartTimer = setTimeout(async () => {
    mediaStartTimer = null;
    if (!renderstreaming || isTearingDown) {
      return;
    }

    const video = document.getElementById('Video');
    if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      mediaReconnectAttempts = 0;
      return;
    }

    // A guest is expected to arrive before the show does, now that entering the green room means
    // connecting to it. Giving up after three tries would strand anyone early, so they keep waiting
    // and are told they are waiting for the show rather than told to restart Unity.
    if (!isGreenRoomGuest && mediaReconnectAttempts >= MAX_MEDIA_RECONNECT_ATTEMPTS) {
      setStatusMessage('No video received. Restart Unity Play mode, then click Disconnect and Join.');
      return;
    }

    mediaReconnectAttempts++;
    await teardownConnection('', false);
    await new Promise(resolve => setTimeout(resolve, MEDIA_RECONNECT_DELAY_MS));
    setStatusMessage(isGreenRoomGuest
      ? 'Waiting for the show to come up. You will be connected to the green room automatically.'
      : `Waiting for Unity video. Reconnecting (${mediaReconnectAttempts}/${MAX_MEDIA_RECONNECT_ATTEMPTS})...`);
    setUiState('connecting');
    videoPlayer.createPlayer(playerDiv);
    videoPlayer.startPlayback();
    await setupRenderStreaming();
  }, MEDIA_START_TIMEOUT_MS);
}

function clearMediaStartTimeout() {
  if (mediaStartTimer != null) {
    clearTimeout(mediaStartTimer);
    mediaStartTimer = null;
  }
}

function scheduleMicrophoneStart() {
  clearMicrophoneStart();
  if (!micCheck || !micCheck.checked || !mayGoLive()) {
    return;
  }

  // Unity adds outbound media immediately after the initial data-channel
  // answer. Let that offer/answer settle before the browser adds its mic
  // transceiver, otherwise both impolite peers can reject each other's offer.
  microphoneStartTimer = setTimeout(() => {
    microphoneStartTimer = null;
    if (renderstreaming && !isTearingDown && micCheck.checked) {
      void startMicrophone();
    }
  }, MICROPHONE_START_DELAY_MS);
}

function clearMicrophoneStart() {
  if (microphoneStartTimer != null) {
    clearTimeout(microphoneStartTimer);
    microphoneStartTimer = null;
  }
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
  if (!renderstreaming || isTearingDown || pointerLockControlRecoveryTimer != null) {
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
    if (!renderstreaming || isTearingDown) {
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
  if (!renderstreaming || isTearingDown) {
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
    if (!renderstreaming || isTearingDown) {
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
    sendWebcamState();
  };
  const onInterrupted = () => {
    if (channel !== greenRoomChannel) {
      return;
    }
    greenRoomChannel = null;
    scheduleGreenRoomRecovery();
  };
  const onMessage = event => {
    if (channel === greenRoomChannel && !isTearingDown) {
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
  if (!renderstreaming || isTearingDown || greenRoomRecoveryTimer != null) {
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

function resetGreenRoomChannel() {
  clearGreenRoomRecovery();
  clearWaitingBriefing();
  const channel = greenRoomChannel;
  greenRoomChannel = null;
  if (channel && channel.readyState !== 'closed') {
    channel.close();
  }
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

  if (message.type === 'briefing') {
    applyWaitingBriefing(message);
    return;
  }

  if (message.type === 'state') {
    // The host has bound its receiver. Replay the switch even if our open event came first.
    sendWebcamState();
    void applyGreenRoomAdmission(message.admitted === true,
      message.microphoneAllowed ?? message.admitted === true, message.microphoneHoldReason || '');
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
async function applyGreenRoomAdmission(admitted, microphoneAllowed = admitted, holdReason = '') {
  const previouslyAllowed = mayGoLive();
  greenRoomAdmitted = admitted;
  hostMicrophoneAllowed = microphoneAllowed;
  microphoneHoldReason = holdReason;
  if (admitted) clearWaitingBriefing();
  updateGreenRoomBanner();
  updateMicState();

  if (!mayGoLive()) {
    clearMicrophoneStart();
    stopMicrophone();
    return;
  }

  // Keep microphone startup behind admission and its negotiation settle delay.
  if (!previouslyAllowed) scheduleMicrophoneStart();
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

async function setupAudioInputSelect() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    return;
  }
  if (!audioSelect) {
    return;
  }

  const deviceInfos = await navigator.mediaDevices.enumerateDevices();
  const selected = audioSelect.value;
  audioSelect.innerHTML = '';

  for (let i = 0; i !== deviceInfos.length; ++i) {
    const deviceInfo = deviceInfos[i];
    if (deviceInfo.kind === 'audioinput') {
      const option = document.createElement('option');
      option.value = deviceInfo.deviceId;
      option.text = deviceInfo.label || `mic ${audioSelect.length + 1}`;
      option.selected = !!selected && selected === option.value;
      audioSelect.appendChild(option);
    }
  }
  if (!audioSelect.length) audioSelect.add(new Option('Default microphone', ''));
}

async function setupVideoInputSelect() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    return;
  }
  if (!videoSelect) {
    return;
  }

  const deviceInfos = await navigator.mediaDevices.enumerateDevices();
  videoSelect.innerHTML = '';

  for (let i = 0; i !== deviceInfos.length; ++i) {
    const deviceInfo = deviceInfos[i];
    if (deviceInfo.kind === 'videoinput') {
      const option = document.createElement('option');
      option.value = deviceInfo.deviceId;
      option.text = deviceInfo.label || `camera ${videoSelect.length + 1}`;
      videoSelect.appendChild(option);
    }
  }
  if (!videoSelect.length) videoSelect.add(new Option('Default camera', ''));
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

function buildMicrophoneOutput(stream, onFallback) {
  return createMicrophoneOutput(stream, getRNNoiseConfiguration(), micVolume(), onFallback);
}

async function startMicrophone() {
  if (microphoneStartPromise) return microphoneStartPromise;
  const pending = startMicrophoneInternal(microphoneCaptureGeneration);
  microphoneStartPromise = pending;
  try { await pending; }
  finally { if (microphoneStartPromise === pending) microphoneStartPromise = null; }
}

function openMicrophoneStream() {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() ?? {};
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: audioSelect && audioSelect.value ? { exact: audioSelect.value } : undefined,
      echoCancellation: supported.echoCancellation ? true : undefined,
      noiseSuppression: supported.noiseSuppression ? !getRNNoiseConfiguration().enabled : undefined,
      autoGainControl: supported.autoGainControl ? false : undefined,
      channelCount: supported.channelCount ? 1 : undefined,
      sampleRate: supported.sampleRate ? 48000 : undefined,
      sampleSize: supported.sampleSize ? 16 : undefined
    }
  });
}

async function startMicrophoneInternal(generation) {
  if (!renderstreaming || !mayGoLive() || !micCheck?.checked || isTearingDown) {
    return;
  }

  if (localAudioTrack && localAudioTrack.readyState === 'live') {
    localAudioTrack.enabled = true;
    localAudioRawStream.getAudioTracks()[0].enabled = true;
    await ensureMicrophoneTrackAttached();
    return;
  }

  let capturedStream;
  try {
    if (microphonePermissionRequest) {
      await microphonePermissionRequest;
      if (generation !== microphoneCaptureGeneration || !renderstreaming || !mayGoLive() || !micCheck?.checked || isTearingDown) return;
    }
    capturedStream = await openMicrophoneStream();
  } catch (err) {
    if (generation !== microphoneCaptureGeneration) return;
    setStatusMessage(`Microphone error: ${err.message || err}`);
    micCheck.checked = false;
    updateMicState();
    return;
  }

  if (generation !== microphoneCaptureGeneration || !renderstreaming || !mayGoLive() || !micCheck?.checked || isTearingDown) {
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
      liveMicOutput = buildMicrophoneOutput(capturedStream, error => {
        console.warn('[RNNoise] Using direct microphone audio:', error);
        setStatusMessage('RNNoise fallback active: using direct microphone audio.');
      });
      await liveMicOutput.start();
      if (generation !== microphoneCaptureGeneration) return;
      if (!micCheck.checked || !mayGoLive() || isTearingDown) {
        stopMicrophone();
        return;
      }
      localAudioTrack = liveMicOutput.stream.getAudioTracks()[0];
      stopLiveMicMeter?.();
      stopLiveMicMeter = attachLevelMeter(liveMicOutput.signal, liveMicOutput.context, micLevel, micLevelReadout);
    } else {
      localAudioTrack = rawTrack;
    }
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
  if (!renderstreaming || !localAudioTrack || !mayGoLive() || !micCheck?.checked || isTearingDown) {
    return;
  }

  prepareMediaSenders();
  await micTransceiver.sender.replaceTrack(localAudioTrack);
}

function stopMicrophone() {
  microphoneCaptureGeneration++;
  microphoneStartPromise = null;
  if (micTransceiver && micTransceiver.sender) {
    micTransceiver.sender.replaceTrack(null).catch(() => {});
  }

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
  const live = wanted && mayGoLive();

  if (micStateLabel && micCheck) {
    micStateLabel.textContent = wanted
      ? (live ? 'Enabled' : microphoneHoldReason === 'story' ? 'Held · off scene'
        : microphoneHoldReason === 'host' ? 'Muted by host' : 'On when admitted')
      : 'Disabled';
  }
  if (audioSelect) {
    audioSelect.disabled = false;
  }

  if (micToggleButton) {
    // Muted is the loud state: a guest needs to be able to tell at a glance that the room cannot
    // hear them, and waiting in the green room is a kind of muted they did not choose - so it reads
    // as muted, in its own colour.
    micToggleButton.classList.toggle('is-muted', !live);
    micToggleButton.classList.toggle('is-held', wanted && !live);
    micToggleButton.setAttribute('aria-pressed', (!live).toString());

    // Still live while a guest waits: what it sets then is what happens the moment they are let in.
    const hostHold = microphoneHoldReason === 'story' ? 'Your microphone is held while you are off scene'
      : microphoneHoldReason === 'host' ? 'Your microphone is muted by the host'
        : 'Your microphone will go live when a cast member brings you in';
    const label = mayGoLive()
      ? (live ? 'Mute microphone' : 'Unmute microphone')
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
  return (greenRoomAdmitted ?? !isGreenRoomGuest) && hostMicrophoneAllowed;
}

/**
 * The one way the microphone changes, for both the settings toggle and the quick button in the
 * connected toolbar. They are two views of a single piece of state, so neither may set it alone.
 */
async function setMicEnabled(enabled) {
  if (!micCheck) {
    return;
  }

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
    localAudioRawStream.getAudioTracks()[0].enabled = false;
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

  const constraints = {
    video: {
      deviceId: videoSelect && videoSelect.value ? { exact: videoSelect.value } : undefined,
      width: { ideal: 3840 },
      height: { ideal: 2160 },
      frameRate: { ideal: 30 }
    }
  };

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
  if (generation !== webcamCaptureGeneration || !webcamCheck?.checked || isTearingDown) {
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
  await requestHighestWebcamResolution(capturedTrack);
  if (localVideoTrack !== capturedTrack || !webcamCheck?.checked || isTearingDown) return;
  capturedTrack.contentHint = 'detail';

  if (webcamPreview) {
    webcamPreview.srcObject = localVideoStream;
    webcamPreview.play?.().catch(() => {});
  }
  updateWebcamState();
  await ensureWebcamTrackAttached();
}

async function requestHighestWebcamResolution(track) {
  if (!track || typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') {
    return;
  }

  const capabilities = track.getCapabilities();
  const maxWidth = Number.isFinite(capabilities.width?.max) ? capabilities.width.max : 0;
  const maxHeight = Number.isFinite(capabilities.height?.max) ? capabilities.height.max : 0;
  if (!maxWidth || !maxHeight) {
    return;
  }

  const maxFrameRate = Number.isFinite(capabilities.frameRate?.max)
    ? Math.min(capabilities.frameRate.max, 30)
    : 30;
  const resolutions = [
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
      width: { ideal: maxWidth },
      height: { ideal: maxHeight },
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
  if (!renderstreaming || !localVideoTrack) {
    return;
  }

  prepareMediaSenders();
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
    await setMicEnabled(micCheck.checked);
    if (canPreviewMic()) void localMicPreview?.start();
  });
}

if (micToggleButton) {
  micToggleButton.addEventListener('click', async () => {
    await setMicEnabled(!(micCheck && micCheck.checked));
  });
}

if (audioSelect) {
  audioSelect.addEventListener('change', async () => {
    localMicPreview?.stop();
    if (canPreviewMic()) void localMicPreview?.start();
    // Retire the old device even while muted; unmuting must use the newly selected input.
    stopMicrophone();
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

function restoreUsername() {
  const saved = window.localStorage.getItem('lg_username') || '';
  if (saved) {
    usernameInput.value = sanitizeUsername(saved);
  }
  usernameInput.addEventListener('input', () => {
    usernameInput.value = sanitizeUsername(usernameInput.value);
  });
}

function saveUsername(value) {
  window.localStorage.setItem('lg_username', value);
}

async function setupAdmission() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  if (params.has('cast')) {
    admissionKind = 'cast';
    admissionKey = params.get('cast') || '';
    try {
      const result = await admissionFetch('/admission/cast', {
        method: 'POST',
        body: JSON.stringify({ key: admissionKey }),
      });
      admissionIdentity = result.identity;
      admissionToken = result.token;
      usernameInput.value = sanitizeUsername(result.identity.username);
      usernameInput.readOnly = false;
      // Apply the pass's initial choice once; join/reconnect keeps the user's later toggle.
      await setMicEnabled(result.identity.microphoneEnabledByDefault !== false);
      joinButton.disabled = false;
      setStatusMessage('');
    } catch (error) {
      disableAdmission(error);
    }
  } else if (params.has('guest')) {
    admissionKind = 'guest';
    isGreenRoomGuest = true;
    admissionKey = params.get('guest') || '';
    usernameInput.readOnly = true;
    joinButton.textContent = 'Enter green room';
    try {
      const result = await admissionFetch('/admission/guest/preview', {
        method: 'POST',
        body: JSON.stringify({ key: admissionKey }),
      });
      admissionIdentity = result.identity;
      usernameInput.value = sanitizeUsername(result.identity.username);
      joinButton.disabled = false;
      setStatusMessage(
        'You can watch from the green room. Your microphone stays off air until a cast member brings you in.');
    } catch (error) {
      disableAdmission(error);
    }
  } else {
    disableAdmission(new Error('This page requires a private cast or guest access link.'));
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
    throw new Error(payload.error || 'Access could not be verified.');
  }
  return payload;
}

function disableAdmission(error) {
  admissionKind = null;
  admissionKey = '';
  admissionToken = '';
  joinButton.disabled = true;
  setStatusMessage(error instanceof Error ? error.message : String(error));
}

/** @type {RTCStatsReport} */
let lastStats;
/** @type {number} */
let intervalId;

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

    const array = createDisplayStringArray(stats, lastStats, videoPlayer.audioElement);
    if (array.length && statsDiv) {
      statsDiv.innerHTML = array.join('<br>');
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
