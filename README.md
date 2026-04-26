# okDriver IoT Streaming Project

Real-time video streaming using WebRTC with Socket.IO signaling and latency monitoring.

## Features

- Mobile broadcaster page for camera and microphone capture
- Viewer dashboard with live video, one-way latency, RTT, and sample count
- Browser-stored analytics settings for quality thresholds and ping interval
- Architecture page explaining the peer-to-peer flow
- Health endpoint for simple runtime checks

## Routes

- `/`
- `/broadcast`
- `/dashboard`
- `/analytics-settings`
- `/architecture`
- `/healthz`

## Setup

```bash
npm install
npm start
```

The server runs at `http://127.0.0.1:3000`.

## How It Works

1. The broadcaster opens `/broadcast` and starts camera access.
2. The broadcaster announces availability through Socket.IO.
3. The dashboard opens `/dashboard` and requests the active stream.
4. The server relays offers, answers, and ICE candidates between both peers.
5. Media flows directly over WebRTC.
6. The broadcaster sends periodic ping messages over a data channel.
7. The viewer replies, and the broadcaster returns measured latency metrics for display.

## Testing Notes

- For the broadcaster page, use `localhost` or HTTPS so camera access is allowed.
- Open `/broadcast` and `/dashboard` in separate tabs or devices.
- After stopping the broadcaster, the dashboard should reset to:
  - `Waiting for broadcaster`
  - latency values `--`
  - RTT values `--`
  - sample count `0`
  - overlay hidden

## Troubleshooting

- If the camera does not open, confirm browser permission for camera and microphone.
- If the dashboard does not reconnect, refresh both tabs once so they load the latest client files.
- If streaming works on the same machine but not across networks, add a TURN server in addition to STUN.
