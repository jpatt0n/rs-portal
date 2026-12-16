import { useEffect } from "react"
import { Navigate } from "react-router-dom"

const PROD_SIGNALING_BASE_URL = "https://stream.renderedsenseless.com"
const LOCAL_SIGNALING_PORT = 55055
declare const __RENDER_STREAMING_BASE_PATH__: string
const RENDER_STREAMING_BASE_PATH = __RENDER_STREAMING_BASE_PATH__
const BODY_CLASS = "rs-app"

declare global {
  interface Window {
    RENDER_STREAMING_CONFIG?: {
      signalingBaseUrl?: string
      basePath?: string
      iceServers?: RTCIceServer[]
      rnnoise?: {
        enabled?: boolean
        preferSimd?: boolean
        maxChannels?: number
        workletPath?: string
        wasmPath?: string
        simdWasmPath?: string
      }
    }
  }
}

const resolveSignalingBaseUrl = () => {
  const { hostname } = window.location

  if (
    hostname === "renderedsenseless.com" ||
    hostname === "www.renderedsenseless.com" ||
    hostname.endsWith(".renderedsenseless.com")
  ) {
    return PROD_SIGNALING_BASE_URL
  }

  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return `http://localhost:${LOCAL_SIGNALING_PORT}`
  }

  return `http://${hostname}:${LOCAL_SIGNALING_PORT}`
}

const ensureStylesheet = (id: string, href: string) => {
  if (document.getElementById(id)) {
    return
  }

  const link = document.createElement("link")
  link.id = id
  link.rel = "stylesheet"
  link.href = href
  document.head.appendChild(link)
}

const isEditableTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.isContentEditable) {
    return true
  }

  const tagName = target.tagName
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT"
}

const isCloseTabShortcut = (event: KeyboardEvent) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) {
    return false
  }

  if (event.code === "KeyW") {
    return true
  }

  return typeof event.key === "string" && event.key.toLowerCase() === "w"
}

function Access() {
  const accessParams = new URLSearchParams(window.location.hash.replace(/^#/, ""))
  const hasPrivateAccessLink = Boolean(accessParams.get("cast") || accessParams.get("guest"))

  useEffect(() => {
    if (!hasPrivateAccessLink) {
      return
    }

    const previousTitle = document.title
    document.title = "Rendered Senseless | Join"
    const body = document.body
    body.classList.add(BODY_CLASS)
    body.dataset.state = "ready"

    const existingConfig = window.RENDER_STREAMING_CONFIG || {}
    window.RENDER_STREAMING_CONFIG = {
      signalingBaseUrl: existingConfig.signalingBaseUrl ?? resolveSignalingBaseUrl(),
      basePath: existingConfig.basePath ?? RENDER_STREAMING_BASE_PATH,
      iceServers: existingConfig.iceServers,
      rnnoise: {
        enabled: true,
        preferSimd: true,
        maxChannels: 1,
        ...existingConfig.rnnoise,
      },
    }

    ensureStylesheet("renderstreaming-main-css", `${RENDER_STREAMING_BASE_PATH}/css/main.css`)
    ensureStylesheet("renderstreaming-receiver-css", `${RENDER_STREAMING_BASE_PATH}/receiver/css/style.css`)

    ensureStylesheet("renderstreaming-studio-css", `${RENDER_STREAMING_BASE_PATH}/receiver/css/studio.css`)

    // The receiver already requires modern WebRTC and AbortSignal APIs.
    // Use native EventTarget and ResizeObserver so an unrelated CDN outage
    // cannot block the device check. Dynamic imports are cached by URL.
    void import(/* @vite-ignore */ `${RENDER_STREAMING_BASE_PATH}/receiver/js/main.js`).catch(() => {
      const status = document.getElementById("statusMessage")
      if (status) {
        status.hidden = false
        status.textContent = "The player could not load. Check your connection and reload this page."
      }
    })

    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (document.body.dataset.state !== "connected") {
        return
      }

      if (isEditableTarget(event.target) || !isCloseTabShortcut(event)) {
        return
      }

      if (event.cancelable) {
        event.preventDefault()
      }
      event.stopPropagation()
      event.stopImmediatePropagation()
    }

    window.addEventListener("keydown", onWindowKeyDown, true)

    return () => {
      window.dispatchEvent(new Event("receiver-leave"))
      document.title = previousTitle
      body.classList.remove(BODY_CLASS)
      delete body.dataset.state
      window.removeEventListener("keydown", onWindowKeyDown, true)
    }
  }, [hasPrivateAccessLink])

  if (!hasPrivateAccessLink) {
    return <Navigate to="/" replace />
  }

  return (
    <div id="container">
      <div id="warning" hidden />

      <div id="player">
        <div id="overlay">
          <div id="settingsPanel" className="panel">
            <main className="studio-stage">
              <header className="studio-mast">
                <img className="studio-wordmark" src={`${RENDER_STREAMING_BASE_PATH}/receiver/images/wordmark.png`} alt="Rendered Senseless" width="660" height="187" />
              </header>

              <div className="studio-layout">
                <div className="studio-heading">
                  <h1>Join the show<span aria-hidden="true">.</span></h1>
                </div>

                <div className="field studio-name">
                  <label htmlFor="usernameInput">Username</label>
                  <input id="usernameInput" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Your username" />
                </div>

                <div id="joinMediaSettings"><div id="mediaSettings">
                  <section className="device-section mic-section" aria-labelledby="micHeading">
                    <div className="device-heading">
                      <h2 id="micHeading"><label htmlFor="audioSource">Microphone</label></h2>
                      <label className="toggle switch-toggle">
                        <input type="checkbox" id="micCheck" aria-label="Enable microphone" autoComplete="off" defaultChecked />
                        <span className="switch-track" aria-hidden="true" />
                        <span id="micStateLabel">Enabled</span>
                      </label>
                    </div>
                    <select id="audioSource" autoComplete="off"><option value="">Default microphone</option></select>
                    <div className="sound-check">
                      <div className="meter-row">
                        <span id="micLevelLabel">Input level</span>
                        <div id="micLevel" role="meter" aria-labelledby="micLevelLabel" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={-60} aria-valuetext="Idle" data-zone="idle">
                          <span className="meter-fill" />
                          <span className="meter-peak" />
                        </div>
                        <output id="micLevelReadout" className="meter-readout">Idle</output>
                      </div>
                      <div className="gain-row">
                        <label htmlFor="micGain">Input volume</label>
                        <input id="micGain" aria-valuetext="100%" type="range" min="0" max="200" step="5" defaultValue="100" />
                        <output id="micGainValue" htmlFor="micGain">100%</output>
                      </div>
                      <div className="test-actions">
                        <button type="button" id="hearMic" aria-pressed="false" disabled>Hear myself</button>
                        <span id="micTestStatus" role="status">Checking microphone access...</span>
                      </div>
                      <details id="micOptions">
                        <summary>
                          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                            <path d="M2 5h3m4 0h9M2 15h9m4 0h3" />
                            <circle cx="7" cy="5" r="2" /><circle cx="13" cy="15" r="2" />
                          </svg>
                          Mic settings
                          <span id="micModeSummary">Studio</span>
                        </summary>
                        <div className="mic-options-body">
                          <label htmlFor="micMode">Noise suppression</label>
                          <select id="micMode" autoComplete="off" aria-describedby="micModeHelp">
                            <option value="studio">Studio · FastEnhancer Base</option>
                            <option value="light">Light · RNNoise</option>
                            <option value="strong">Strong · DeepFilterNet3</option>
                            <option value="off">Off · External processing</option>
                          </select>
                          <div id="micModeHelp" className="mic-hint"></div>
                          <div id="micDynamics">
                            <label className="mic-setting" id="micReactionRow">
                              <input type="checkbox" id="micReactions" />
                              <span>Preserve laughter and reactions</span>
                            </label>
                            <label className="mic-setting">
                              <input type="checkbox" id="micLeveling" />
                              <span>Level quiet and loud speech</span>
                            </label>
                            <label className="mic-setting">
                              <input type="checkbox" id="micLimiter" />
                              <span>Limit loud peaks</span>
                            </label>
                          </div>
                          <div className="mic-take">
                            <div className="mic-take-actions">
                              <button type="button" id="micRecord" disabled>Record test</button>
                              <button type="button" id="micReplay" disabled>Play test</button>
                            </div>
                            <div id="micTakeStatus" role="status" className="mic-hint">Enable your microphone to record.</div>
                          </div>
                        </div>
                      </details>
                      <div id="micFilterStatus" role="status" hidden></div>
                    </div>
                  </section>

                  <section className="device-section camera-section" aria-labelledby="cameraHeading">
                    <div className="device-heading">
                      <h2 id="cameraHeading"><label htmlFor="videoSource">Camera</label></h2>
                      <label className="toggle switch-toggle">
                        <input type="checkbox" id="webcamCheck" aria-label="Enable camera" autoComplete="off" />
                        <span className="switch-track" aria-hidden="true" />
                        <span id="webcamStateLabel">Disabled</span>
                      </label>
                    </div>
                    <select id="videoSource" autoComplete="off"><option value="">Default camera</option></select>
                  </section>

                  <div className="webcam-preview" aria-label="Camera preview">
                    <video id="webcamPreview" muted playsInline />
                    <div id="webcamPreviewPlaceholder" className="webcam-preview__placeholder">
                      <img className="placeholder-hostbot" src={`${RENDER_STREAMING_BASE_PATH}/receiver/images/hostbot.webp`} alt="" aria-hidden="true" />
                      <span className="placeholder-caption">Camera on standby</span>
                    </div>
                    <div className="preview-caption">
                      <span>Camera monitor</span>
                      <span className="preview-state">Camera off</span>
                    </div>
                  </div>
                </div></div>

                <div className="studio-actions">
                  <button id="joinButton" type="button" disabled>Join session</button>
                </div>
              </div>
            </main>
          </div>

          <div id="statusMessage" className="status toast" aria-live="polite" hidden />

          <div id="connectedTools" className="connected-tools" hidden>
            <button
              id="statsToggle"
              className="connected-icon-button"
              type="button"
              aria-expanded="false"
              aria-controls="statsPanel"
              aria-label="Connection stats"
              title="Connection stats"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 14h4v7H4zm6-6h4v13h-4zm6-5h4v18h-4z" /></svg>
            </button>
            <button id="disconnectButton" className="connected-icon-button" type="button" aria-label="Disconnect" title="Disconnect" hidden>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M11 2h2v10h-2zm6.36 2.64-1.42 1.42a8 8 0 1 1-7.88 0L6.64 4.64a10 10 0 1 0 10.72 0Z" /></svg>
            </button>
            <button
              id="inputSettingsToggle"
              className="connected-icon-button"
              type="button"
              aria-expanded="false"
              aria-controls="inputSettingsPanel"
              aria-label="Settings"
              title="Settings"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M19.14 12.94c.04-.3.06-.61.06-.94s-.02-.64-.07-.94l2.03-1.58-1.92-3.32-2.39.96a7.1 7.1 0 0 0-1.62-.94L14.87 3h-3.84l-.36 3.18c-.58.24-1.12.55-1.62.94l-2.39-.96-1.92 3.32 2.03 1.58c-.05.3-.08.62-.08.94s.03.64.08.94l-2.03 1.58 1.92 3.32 2.39-.96c.5.39 1.04.7 1.62.94l.36 3.18h3.84l.36-3.18c.58-.24 1.12-.55 1.62-.94l2.39.96 1.92-3.32-2.02-1.58ZM12.95 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" />
              </svg>
            </button>
            <button
              id="micToggleButton"
              className="connected-icon-button mic-toggle"
              type="button"
              aria-pressed="false"
              aria-label="Mute microphone"
              title="Mute microphone"
            >
              <svg className="mic-icon mic-icon--live" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
              </svg>
              <svg className="mic-icon mic-icon--muted" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M15 11V5a3 3 0 0 0-5.94-.6l5.85 5.85c.06-.08.09-.16.09-.25Zm4 0h-2a4.98 4.98 0 0 1-.82 2.74l1.45 1.45A6.96 6.96 0 0 0 19 11ZM3.41 2.86 2 4.27l7 7V11a3 3 0 0 0 3 3c.22 0 .43-.03.63-.08l1.83 1.83A5 5 0 0 1 7 11H5a7 7 0 0 0 6 6.92V21h2v-3.08a6.9 6.9 0 0 0 2.86-1.05l3.87 3.87 1.41-1.41L3.41 2.86Z" />
              </svg>
            </button>
            <button id="webcamToggleButton" className="connected-icon-button webcam-toggle is-disabled" type="button" aria-pressed="false" aria-label="Enable webcam" title="Enable webcam">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M3 5h12a2 2 0 0 1 2 2v3l5-3v10l-5-3v3a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
                <path className="webcam-slash" d="m2 2 20 20" fill="none" stroke="currentColor" strokeWidth="2.5" />
              </svg>
            </button>
          </div>
          <div
            id="inputSettingsPanel"
            className="input-settings-panel"
            aria-labelledby="inputSettingsTitle"
            hidden
          >
            <div id="inputSettingsTitle" className="input-settings-title">Settings</div>
            <div id="connectedMediaSettings" />
            <div className="input-settings-section">
              <label htmlFor="mouseSensitivityRange">Camera speed</label>
              <div className="sensitivity-control">
                <input id="mouseSensitivityRange" type="range" min="0.1" max="4" step="0.1" defaultValue="1" />
                <input
                  id="mouseSensitivityNumber"
                  type="number"
                  min="0.1"
                  max="4"
                  step="0.1"
                  defaultValue="1.0"
                  inputMode="decimal"
                  aria-label="Camera speed multiplier"
                />
              </div>
              <div className="input-settings-hint">Saved on this browser.</div>
            </div>
          </div>
          <div id="statsPanel" className="stats-panel" hidden>
            <div id="message" />
          </div>

          <div id="greenRoomBanner" className="green-room-banner" aria-live="polite" hidden>
            <div className="green-room-copy">
              <div id="greenRoomTitle" className="green-room-title">
                You are in the green room
              </div>
              <div id="greenRoomDetail" className="green-room-detail">
                You can see and hear the show. Your microphone is off while you wait. A cast member will bring you in.
              </div>
            </div>
            <button id="waitingBriefingToggle" className="green-room-brief-button" type="button" aria-expanded="false" aria-controls="waitingBriefing" hidden>
              Story &amp; roles
            </button>
          </div>

          <aside id="waitingBriefing" className="waiting-briefing" aria-label="Waiting room story and role briefing" hidden>
            <div className="briefing-header">
              <div className="briefing-title-group">
                <h2 id="briefingEpisodeTitle">Episode</h2>
                <div id="briefingSceneMeta" className="briefing-meta" />
              </div>
              <button id="waitingBriefingClose" className="briefing-close" type="button" aria-label="Close briefing">&times;</button>
            </div>
            <div className="briefing-tabs" role="tablist" aria-label="Briefing sections">
              <button id="briefingTabRoles" className="briefing-tab is-active" type="button" role="tab" aria-selected="true" aria-controls="briefingRolesPane">Your character</button>
              <button id="briefingTabStory" className="briefing-tab" type="button" role="tab" aria-selected="false" aria-controls="briefingStoryPane">Story</button>
            </div>
            <div id="briefingRolesPane" className="briefing-body" role="tabpanel" aria-labelledby="briefingTabRoles">
              <div id="briefingRoleChoices" className="briefing-role-choices" hidden />
              <div id="briefingRoleContent" className="briefing-role-content" />
            </div>
            <div id="briefingStoryPane" className="briefing-body" role="tabpanel" aria-labelledby="briefingTabStory" hidden>
              <div id="briefingStoryContent" className="briefing-story-content" />
            </div>
          </aside>

        </div>
      </div>
    </div>
  )
}

export default Access
