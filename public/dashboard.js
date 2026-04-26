const socket = io();

const RTC_CONFIG = {
  iceServers: [
    {
      urls: "stun:stun.l.google.com:19302"
    }
  ]
};

const DEFAULT_SETTINGS = {
  excellentMax: 150,
  goodMax: 300,
  moderateMax: 500,
  pingInterval: 500,
  showOverlay: true
};

const SETTINGS_KEY = "okdriver.analytics.settings";

const viewerState = document.getElementById("viewerState");
const remoteVideo = document.getElementById("remoteVideo");
const qualityOverlay = document.getElementById("qualityOverlay");
const requestStreamButton = document.getElementById("requestStream");
const resetStatsButton = document.getElementById("resetStats");
const socketViewerState = document.getElementById("socketViewerState");
const latencyCurrent = document.getElementById("latencyCurrent");
const latencyAverage = document.getElementById("latencyAverage");
const latencyRange = document.getElementById("latencyRange");
const rttCurrent = document.getElementById("rttCurrent");
const rttAverage = document.getElementById("rttAverage");
const sampleCount = document.getElementById("sampleCount");
const dashboardLog = document.getElementById("dashboardLog");

let broadcasterId = null;
let peerConnection = null;
let metricsChannel = null;
let remoteStream = null;
let streamRequestInFlight = false;
let requestTimeoutId = null;
let oneWaySamples = [];
let rttSamples = [];

function hasActiveSession() {
  return Boolean(
    peerConnection &&
      ["connecting", "connected"].includes(peerConnection.connectionState || "")
  );
}

function getSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (error) {
    return { ...DEFAULT_SETTINGS };
  }
}

function addLog(message) {
  const entry = document.createElement("div");
  entry.className = "log-entry";
  entry.textContent = `${new Date().toLocaleTimeString()} - ${message}`;
  dashboardLog.prepend(entry);
}

function updatePill(element, text, tone) {
  element.textContent = text;
  element.classList.remove("online", "offline", "warning", "neutral");
  if (tone) {
    element.classList.add(tone);
  }
}

function average(values) {
  if (!values.length) {
    return null;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function range(values) {
  if (!values.length) {
    return null;
  }

  return {
    min: Math.min(...values),
    max: Math.max(...values)
  };
}

function formatMs(value) {
  return value == null ? "--" : `${Math.round(value)} ms`;
}

function qualityForLatency(latencyMs) {
  const settings = getSettings();

  if (latencyMs <= settings.excellentMax) {
    return { label: "Excellent latency", tone: "quality-excellent" };
  }

  if (latencyMs <= settings.goodMax) {
    return { label: "Good latency", tone: "quality-good" };
  }

  if (latencyMs <= settings.moderateMax) {
    return { label: "Moderate latency", tone: "quality-moderate" };
  }

  return { label: "Poor latency", tone: "quality-poor" };
}

function renderStats() {
  const latencyNow = oneWaySamples.length ? oneWaySamples[oneWaySamples.length - 1] : null;
  const rttNow = rttSamples.length ? rttSamples[rttSamples.length - 1] : null;
  const latencyAvg = average(oneWaySamples);
  const rttAvg = average(rttSamples);
  const latencyMinMax = range(oneWaySamples);
  const settings = getSettings();
  const showOverlay = settings.showOverlay && hasActiveSession() && latencyNow != null;

  latencyCurrent.textContent = formatMs(latencyNow);
  latencyAverage.textContent = formatMs(latencyAvg);
  latencyRange.textContent = latencyMinMax
    ? `${Math.round(latencyMinMax.min)} / ${Math.round(latencyMinMax.max)} ms`
    : "--";
  rttCurrent.textContent = formatMs(rttNow);
  rttAverage.textContent = formatMs(rttAvg);
  sampleCount.textContent = String(oneWaySamples.length);

  qualityOverlay.classList.remove(
    "hidden",
    "quality-excellent",
    "quality-good",
    "quality-moderate",
    "quality-poor"
  );

  if (!showOverlay) {
    qualityOverlay.textContent = "No data yet";
    qualityOverlay.classList.add("hidden");
    return;
  }

  const quality = qualityForLatency(latencyNow);
  qualityOverlay.textContent = quality.label;
  qualityOverlay.classList.add(quality.tone);
}

function pushSample(oneWayMs, rttMs) {
  if (oneWayMs != null) {
    oneWaySamples.push(Number(oneWayMs));
    if (oneWaySamples.length > 250) {
      oneWaySamples = oneWaySamples.slice(-250);
    }
  }

  if (rttMs != null) {
    rttSamples.push(Number(rttMs));
    if (rttSamples.length > 250) {
      rttSamples = rttSamples.slice(-250);
    }
  }

  renderStats();
}

function resetStats() {
  oneWaySamples = [];
  rttSamples = [];
  renderStats();
}

function clearSessionMetrics() {
  resetStats();
  qualityOverlay.textContent = "No data yet";
  qualityOverlay.classList.add("hidden");
}

function clearPendingRequest() {
  streamRequestInFlight = false;
  requestStreamButton.disabled = false;

  if (requestTimeoutId) {
    window.clearTimeout(requestTimeoutId);
    requestTimeoutId = null;
  }
}

function cleanupPeer() {
  clearPendingRequest();

  if (metricsChannel) {
    const channel = metricsChannel;
    metricsChannel = null;
    if (channel.readyState !== "closed") {
      channel.close();
    }
  }

  if (peerConnection) {
    const peer = peerConnection;
    peerConnection = null;
    if (peer.signalingState !== "closed") {
      peer.close();
    }
  }

  if (remoteStream) {
    remoteStream.getTracks().forEach((track) => track.stop());
    remoteStream = null;
  }

  remoteVideo.pause();
  remoteVideo.srcObject = null;
  clearSessionMetrics();
}

function requestStream({ manual = false } = {}) {
  if (!socket.connected) {
    addLog("Socket is disconnected.");
    return;
  }

  if (!broadcasterId) {
    updatePill(viewerState, "Waiting for broadcaster", "offline");
    if (manual) {
      addLog("No broadcaster is online yet.");
    }
    return;
  }

  if (hasActiveSession()) {
    if (manual) {
      addLog("Stream already active.");
    }
    return;
  }

  if (streamRequestInFlight) {
    if (manual) {
      addLog("A stream request is already in progress.");
    }
    return;
  }

  streamRequestInFlight = true;
  requestStreamButton.disabled = true;
  updatePill(viewerState, "Requesting stream", "warning");
  addLog(manual ? "Requested the current broadcast." : "Requested the current broadcast.");
  socket.emit("viewer-ready");

  requestTimeoutId = window.setTimeout(() => {
    clearPendingRequest();
    if (!hasActiveSession() && broadcasterId) {
      updatePill(viewerState, "Waiting for broadcaster", "offline");
    }
  }, 1800);
}

function setupMetricsChannel(channel) {
  if (metricsChannel && metricsChannel !== channel && metricsChannel.readyState !== "closed") {
    metricsChannel.close();
  }

  metricsChannel = channel;

  channel.addEventListener("open", () => {
    addLog("Metrics channel open.");
  });

  channel.addEventListener("message", (event) => {
    let payload;

    try {
      payload = JSON.parse(event.data);
    } catch (error) {
      return;
    }

    if (payload.type === "ping") {
      const viewerReceivedAt = Date.now();
      channel.send(
        JSON.stringify({
          type: "pong",
          sentAt: payload.sentAt,
          viewerReceivedAt
        })
      );
      return;
    }

    if (payload.type === "metrics") {
      pushSample(payload.oneWayMs, payload.rttMs);
    }
  });

  channel.addEventListener("close", () => {
    addLog("Metrics channel closed.");
    clearSessionMetrics();
  });
}

function createPeer(senderId) {
  cleanupPeer();
  broadcasterId = senderId;
  remoteStream = new MediaStream();
  remoteVideo.srcObject = remoteStream;

  const peer = new RTCPeerConnection(RTC_CONFIG);
  peerConnection = peer;

  peer.addEventListener("track", (event) => {
    const [firstStream] = event.streams;

    if (firstStream) {
      firstStream.getTracks().forEach((track) => {
        if (!remoteStream.getTracks().some((existingTrack) => existingTrack.id === track.id)) {
          remoteStream.addTrack(track);
        }
      });
      return;
    }

    remoteStream.addTrack(event.track);
  });

  peer.addEventListener("datachannel", (event) => {
    if (event.channel.label === "metrics") {
      setupMetricsChannel(event.channel);
    }
  });

  peer.addEventListener("icecandidate", (event) => {
    if (!event.candidate) {
      return;
    }

    socket.emit("ice-candidate", {
      targetId: senderId,
      candidate: event.candidate
    });
  });

  peer.addEventListener("connectionstatechange", () => {
    const state = peer.connectionState;

    if (state === "connecting") {
      updatePill(viewerState, "Connecting", "warning");
      addLog("Peer state: connecting");
      return;
    }

    if (state === "connected") {
      clearPendingRequest();
      updatePill(viewerState, "Streaming", "online");
      addLog("Peer state: connected");
      return;
    }

    if (["failed", "disconnected", "closed"].includes(state)) {
      addLog(`Peer state: ${state}`);
      clearSessionMetrics();
      updatePill(viewerState, broadcasterId ? "Waiting for broadcaster" : "Disconnected", "offline");
    }
  });

  return peer;
}

socket.on("connect", () => {
  updatePill(socketViewerState, "Socket connected", "online");
  addLog("Socket connected.");
  if (broadcasterId) {
    requestStream();
  }
});

socket.on("disconnect", () => {
  updatePill(socketViewerState, "Socket disconnected", "offline");
  updatePill(viewerState, "Reconnecting", "warning");
  clearPendingRequest();
  addLog("Socket disconnected.");
});

socket.on("broadcaster-status", ({ online, broadcasterId: nextBroadcasterId } = {}) => {
  broadcasterId = online ? nextBroadcasterId : null;

  if (!online) {
    clearPendingRequest();
    updatePill(viewerState, "Waiting for broadcaster", "offline");
    return;
  }

  if (!hasActiveSession()) {
    requestStream();
  }
});

socket.on("broadcaster-available", ({ broadcasterId: nextBroadcasterId } = {}) => {
  broadcasterId = nextBroadcasterId || broadcasterId;
  requestStream();
});

socket.on("broadcaster-offline", () => {
  broadcasterId = null;
  cleanupPeer();
  updatePill(viewerState, "Waiting for broadcaster", "offline");
  addLog("Broadcaster went offline.");
});

socket.on("offer", async ({ senderId, description } = {}) => {
  if (!senderId || !description) {
    return;
  }

  const peer = createPeer(senderId);

  try {
    await peer.setRemoteDescription(description);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);

    socket.emit("answer", {
      targetId: senderId,
      description: peer.localDescription
    });

    clearPendingRequest();
    addLog("Remote description set and answer sent.");
  } catch (error) {
    addLog(`Offer handling error: ${error.message}`);
    cleanupPeer();
    updatePill(viewerState, "Waiting for broadcaster", "offline");
  }
});

socket.on("ice-candidate", async ({ candidate } = {}) => {
  if (!peerConnection || !candidate) {
    return;
  }

  try {
    await peerConnection.addIceCandidate(candidate);
  } catch (error) {
    addLog(`ICE candidate error: ${error.message}`);
  }
});

requestStreamButton.addEventListener("click", () => {
  requestStream({ manual: true });
});

resetStatsButton.addEventListener("click", () => {
  resetStats();
});

renderStats();
