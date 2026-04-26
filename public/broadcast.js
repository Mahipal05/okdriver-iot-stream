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

const broadcasterState = document.getElementById("broadcasterState");
const localVideo = document.getElementById("localVideo");
const startButton = document.getElementById("startBroadcast");
const stopButton = document.getElementById("stopBroadcast");
const socketState = document.getElementById("socketState");
const cameraState = document.getElementById("cameraState");
const watcherCount = document.getElementById("watcherCount");
const peerCount = document.getElementById("peerCount");
const pingIntervalLabel = document.getElementById("pingIntervalLabel");
const broadcastLog = document.getElementById("broadcastLog");

let localStream = null;
let isBroadcasting = false;

const peerConnections = new Map();
const metricsChannels = new Map();
const metricsIntervals = new Map();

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
  broadcastLog.prepend(entry);
}

function updatePill(element, text, tone) {
  element.textContent = text;
  element.classList.remove("online", "offline", "warning", "neutral");
  if (tone) {
    element.classList.add(tone);
  }
}

function refreshCounts() {
  const total = peerConnections.size;
  peerCount.textContent = String(total);
  watcherCount.textContent = `${total} viewer${total === 1 ? "" : "s"}`;
}

function clearMetricsInterval(viewerId) {
  const intervalId = metricsIntervals.get(viewerId);
  if (intervalId) {
    window.clearInterval(intervalId);
    metricsIntervals.delete(viewerId);
  }
}

function cleanupPeer(viewerId) {
  clearMetricsInterval(viewerId);

  const channel = metricsChannels.get(viewerId);
  if (channel) {
    metricsChannels.delete(viewerId);
    if (channel.readyState !== "closed") {
      channel.close();
    }
  }

  const peer = peerConnections.get(viewerId);
  if (peer) {
    peerConnections.delete(viewerId);
    if (peer.signalingState !== "closed") {
      peer.close();
    }
  }

  refreshCounts();
}

function stopAllPeers() {
  for (const viewerId of Array.from(peerConnections.keys())) {
    cleanupPeer(viewerId);
  }
}

function setupMetricsChannel(viewerId, channel) {
  metricsChannels.set(viewerId, channel);

  const sendPing = () => {
    if (channel.readyState !== "open") {
      return;
    }

    channel.send(
      JSON.stringify({
        type: "ping",
        sentAt: Date.now()
      })
    );
  };

  channel.addEventListener("open", () => {
    const { pingInterval } = getSettings();
    pingIntervalLabel.textContent = `${pingInterval} ms`;
    addLog(`Metrics channel open for viewer ${viewerId}`);

    clearMetricsInterval(viewerId);
    metricsIntervals.set(viewerId, window.setInterval(sendPing, pingInterval));
    sendPing();
  });

  channel.addEventListener("message", (event) => {
    let payload;

    try {
      payload = JSON.parse(event.data);
    } catch (error) {
      return;
    }

    if (payload.type !== "pong") {
      return;
    }

    const sentAt = Number(payload.sentAt);
    const viewerReceivedAt = Number(payload.viewerReceivedAt);
    const now = Date.now();
    const rttMs = Number.isFinite(sentAt) ? Math.max(0, now - sentAt) : null;
    const oneWayMs =
      Number.isFinite(sentAt) && Number.isFinite(viewerReceivedAt)
        ? Math.max(0, viewerReceivedAt - sentAt)
        : null;

    if (channel.readyState !== "open") {
      return;
    }

    channel.send(
      JSON.stringify({
        type: "metrics",
        oneWayMs,
        rttMs
      })
    );
  });

  channel.addEventListener("close", () => {
    clearMetricsInterval(viewerId);
    metricsChannels.delete(viewerId);
    addLog(`Metrics channel closed for viewer ${viewerId}`);
  });
}

async function createPeer(viewerId) {
  if (!localStream) {
    return;
  }

  cleanupPeer(viewerId);

  const peer = new RTCPeerConnection(RTC_CONFIG);
  peerConnections.set(viewerId, peer);
  refreshCounts();

  localStream.getTracks().forEach((track) => {
    peer.addTrack(track, localStream);
  });

  const metricsChannel = peer.createDataChannel("metrics");
  setupMetricsChannel(viewerId, metricsChannel);

  peer.addEventListener("icecandidate", (event) => {
    if (!event.candidate) {
      return;
    }

    socket.emit("ice-candidate", {
      targetId: viewerId,
      candidate: event.candidate
    });
  });

  peer.addEventListener("connectionstatechange", () => {
    addLog(`Viewer ${viewerId} state: ${peer.connectionState}`);

    if (["failed", "disconnected", "closed"].includes(peer.connectionState)) {
      cleanupPeer(viewerId);
    }
  });

  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer);

  socket.emit("offer", {
    targetId: viewerId,
    description: peer.localDescription
  });
}

async function startBroadcast() {
  if (isBroadcasting) {
    return;
  }

  const settings = getSettings();
  pingIntervalLabel.textContent = `${settings.pingInterval} ms`;

  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: {
          ideal: "environment"
        }
      },
      audio: true
    });

    localVideo.srcObject = localStream;
    isBroadcasting = true;
    socket.emit("broadcaster-ready");

    updatePill(broadcasterState, "Broadcasting", "online");
    cameraState.textContent = "Live";
    startButton.disabled = true;
    stopButton.disabled = false;
    addLog("Broadcast started.");
  } catch (error) {
    updatePill(broadcasterState, "Offline", "offline");
    cameraState.textContent = "Blocked";
    addLog(`Camera error: ${error.message}`);
  }
}

function stopBroadcast(options = {}) {
  const { notifyServer = true, reason = "Broadcast stopped." } = options;

  stopAllPeers();

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      track.stop();
    });
    localStream = null;
  }

  localVideo.srcObject = null;
  isBroadcasting = false;

  if (notifyServer && socket.connected) {
    socket.emit("broadcaster-stopped");
  }

  updatePill(broadcasterState, "Offline", "offline");
  cameraState.textContent = "Idle";
  startButton.disabled = false;
  stopButton.disabled = true;
  refreshCounts();
  addLog(reason);
}

socket.on("connect", () => {
  socketState.textContent = "Connected";
  addLog("Socket connected.");
});

socket.on("disconnect", () => {
  socketState.textContent = "Disconnected";
  addLog("Socket disconnected.");
});

socket.on("watcher", ({ viewerId } = {}) => {
  if (!viewerId || !isBroadcasting || !localStream) {
    return;
  }

  addLog(`Viewer ${viewerId} requested the stream.`);
  createPeer(viewerId).catch((error) => {
    addLog(`Failed to create peer for ${viewerId}: ${error.message}`);
    cleanupPeer(viewerId);
  });
});

socket.on("answer", async ({ senderId, description } = {}) => {
  const peer = peerConnections.get(senderId);
  if (!peer || !description) {
    return;
  }

  try {
    await peer.setRemoteDescription(description);
  } catch (error) {
    addLog(`Answer error for ${senderId}: ${error.message}`);
  }
});

socket.on("ice-candidate", async ({ senderId, candidate } = {}) => {
  const peer = peerConnections.get(senderId);
  if (!peer || !candidate) {
    return;
  }

  try {
    await peer.addIceCandidate(candidate);
  } catch (error) {
    addLog(`ICE candidate error for ${senderId}: ${error.message}`);
  }
});

socket.on("disconnect-peer", ({ viewerId } = {}) => {
  if (!viewerId) {
    return;
  }

  cleanupPeer(viewerId);
});

socket.on("broadcaster-replaced", () => {
  stopBroadcast({
    notifyServer: false,
    reason: "Another broadcaster took over this session."
  });
});

startButton.addEventListener("click", () => {
  startBroadcast();
});

stopButton.addEventListener("click", () => {
  stopBroadcast();
});

window.addEventListener("beforeunload", () => {
  if (isBroadcasting) {
    stopBroadcast({ notifyServer: true, reason: "Broadcast stopped." });
  }
});

refreshCounts();
pingIntervalLabel.textContent = `${getSettings().pingInterval} ms`;
