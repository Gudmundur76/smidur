import type { Server as HttpServer, IncomingMessage } from "http";
import type { Duplex } from "stream";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * Two-player room relay for browser games (online co-op).
 * The host runs the simulation; the guest sends inputs and receives snapshots.
 * The server only pairs sockets by a 5-char code and forwards text frames.
 */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_MSG = 64 * 1024;
const MAX_MSGS_PER_SEC = 90;
const ROOM_IDLE_MS = 30 * 60 * 1000;
const MAX_ROOMS = 2000;

type Room = { code: string; host: WebSocket | null; guest: WebSocket | null; touched: number };
const rooms = new Map<string, Room>();

export function newRoomCode(): string {
  for (let i = 0; i < 20; i++) {
    let c = "";
    for (let k = 0; k < 5; k++) c += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
  throw new Error("no code");
}

export function roomCount() { return rooms.size; }

function send(ws: WebSocket | null, obj: unknown) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

export function attachSocket(ws: WebSocket, role: "host" | "guest", codeIn: string): void {
  let room: Room | undefined;
  if (role === "host") {
    if (rooms.size >= MAX_ROOMS) { send(ws, { t: "error", error: "busy" }); ws.close(); return; }
    const code = newRoomCode();
    room = { code, host: ws, guest: null, touched: Date.now() };
    rooms.set(code, room);
    send(ws, { t: "hello", code, role });
  } else {
    room = rooms.get(codeIn.toUpperCase());
    if (!room || !room.host) { send(ws, { t: "error", error: "no_room" }); ws.close(); return; }
    if (room.guest) { send(ws, { t: "error", error: "full" }); ws.close(); return; }
    room.guest = ws;
    send(ws, { t: "hello", code: room.code, role });
    send(room.host, { t: "peer", joined: true });
  }
  const r = room;
  let windowStart = Date.now(), count = 0;
  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const now = Date.now();
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    if (++count > MAX_MSGS_PER_SEC) return;
    const text = data.toString();
    if (text.length > MAX_MSG) return;
    r.touched = now;
    const other = role === "host" ? r.guest : r.host;
    if (other && other.readyState === 1) other.send(text);
  });
  ws.on("close", () => {
    if (role === "host") {
      send(r.guest, { t: "peer", left: true, host: true });
      try { r.guest?.close(); } catch { /* noop */ }
      rooms.delete(r.code);
    } else {
      if (r.guest === ws) r.guest = null;
      send(r.host, { t: "peer", left: true });
    }
  });
  ws.on("error", () => { try { ws.close(); } catch { /* noop */ } });
}

export function registerGameRooms(server: HttpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MSG });
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL;
    try { url = new URL(req.url ?? "", "http://x"); } catch { return; }
    if (url.pathname !== "/ws/rooms") return; // other upgrade handlers (dev HMR) keep working
    wss.handleUpgrade(req, socket, head, ws => {
      const role = url.searchParams.get("role") === "guest" ? "guest" : "host";
      attachSocket(ws, role, url.searchParams.get("code") ?? "");
    });
  });
  const t = setInterval(() => {
    const cut = Date.now() - ROOM_IDLE_MS;
    for (const [c, r] of rooms) if (r.touched < cut) { try { r.host?.close(); r.guest?.close(); } catch { /* noop */ } rooms.delete(c); }
  }, 60_000);
  t.unref();
}
