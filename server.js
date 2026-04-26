const path = require("node:path");
const http = require("node:http");

const express = require("express");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*"
  }
});

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const publicDir = path.join(__dirname, "public");
const docsDir = path.join(__dirname, "docs");

let broadcasterId = null;

function handleServerError(error) {
  if (!error) {
    process.exit(1);
    return;
  }

  if (error.code === "EADDRINUSE") {
    console.error(
      `Port ${PORT} on ${HOST} is already in use. Stop the existing server or run with PORT=<another-port>.`
    );
    process.exit(1);
    return;
  }

  if (error.code === "EACCES") {
    console.error(`Permission denied while trying to bind ${HOST}:${PORT}.`);
    process.exit(1);
    return;
  }

  console.error(error);
  process.exit(1);
}

function setNoCacheHeaders(res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Surrogate-Control", "no-store");
}

function broadcasterStatusPayload() {
  return {
    online: Boolean(broadcasterId),
    broadcasterId
  };
}

function sendBroadcasterStatus(target = io) {
  target.emit("broadcaster-status", broadcasterStatusPayload());
}

function goBroadcasterOffline() {
  if (!broadcasterId) {
    return;
  }

  broadcasterId = null;
  io.emit("broadcaster-offline");
  sendBroadcasterStatus();
}

app.use((req, res, next) => {
  setNoCacheHeaders(res);
  next();
});

app.use(express.static(publicDir));
app.use("/docs", express.static(docsDir));

function sendPublicPage(res, fileName) {
  res.sendFile(path.join(publicDir, fileName));
}

app.get("/", (req, res) => {
  sendPublicPage(res, "index.html");
});

app.get("/broadcast", (req, res) => {
  sendPublicPage(res, "broadcast.html");
});

app.get("/dashboard", (req, res) => {
  sendPublicPage(res, "dashboard.html");
});

app.get("/analytics-settings", (req, res) => {
  sendPublicPage(res, "analytics-settings.html");
});

app.get("/architecture", (req, res) => {
  res.sendFile(path.join(docsDir, "architecture.html"));
});

app.get("/healthz", (req, res) => {
  res.json({
    ok: true,
    broadcasterOnline: Boolean(broadcasterId),
    timestamp: new Date().toISOString()
  });
});

io.on("connection", (socket) => {
  sendBroadcasterStatus(socket);

  socket.on("broadcaster-ready", () => {
    if (broadcasterId && broadcasterId !== socket.id) {
      io.to(broadcasterId).emit("broadcaster-replaced");
    }

    broadcasterId = socket.id;
    sendBroadcasterStatus();
    socket.broadcast.emit("broadcaster-available", { broadcasterId });
  });

  socket.on("broadcaster-stopped", () => {
    if (socket.id === broadcasterId) {
      goBroadcasterOffline();
    }
  });

  socket.on("viewer-ready", () => {
    if (!broadcasterId) {
      sendBroadcasterStatus(socket);
      return;
    }

    io.to(broadcasterId).emit("watcher", {
      viewerId: socket.id
    });
  });

  socket.on("offer", ({ targetId, description } = {}) => {
    if (!targetId || !description) {
      return;
    }

    io.to(targetId).emit("offer", {
      senderId: socket.id,
      description
    });
  });

  socket.on("answer", ({ targetId, description } = {}) => {
    if (!targetId || !description) {
      return;
    }

    io.to(targetId).emit("answer", {
      senderId: socket.id,
      description
    });
  });

  socket.on("ice-candidate", ({ targetId, candidate } = {}) => {
    if (!targetId || !candidate) {
      return;
    }

    io.to(targetId).emit("ice-candidate", {
      senderId: socket.id,
      candidate
    });
  });

  socket.on("disconnect", () => {
    if (socket.id === broadcasterId) {
      goBroadcasterOffline();
      return;
    }

    if (broadcasterId) {
      io.to(broadcasterId).emit("disconnect-peer", {
        viewerId: socket.id
      });
    }
  });
});

server.on("error", handleServerError);

server.listen(PORT, HOST, () => {
  console.log(`okDriver stream server listening on http://${HOST}:${PORT}`);
});
