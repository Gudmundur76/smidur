import { describe, expect, it } from "vitest";
import { createServer } from "http";
import { WebSocket } from "ws";
import { registerGameRooms, roomCount } from "./gameRooms";

function open(url: string) {
  return new Promise<{ ws: WebSocket; msgs: any[] }>((res, rej) => {
    const ws = new WebSocket(url); const msgs: any[] = [];
    ws.on("message", d => msgs.push(JSON.parse(d.toString())));
    ws.on("open", () => res({ ws, msgs })); ws.on("error", rej);
  });
}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

describe("game rooms relay", () => {
  it("pairs host and guest, relays frames, closes on host leave", async () => {
    const server = createServer(); registerGameRooms(server);
    await new Promise<void>(r => server.listen(0, r));
    const port = (server.address() as any).port; const base = `ws://127.0.0.1:${port}/ws/rooms`;
    const h = await open(`${base}?role=host`); await wait(60);
    const code = h.msgs[0].code; expect(code).toMatch(/^[A-Z2-9]{5}$/); expect(roomCount()).toBe(1);
    const g = await open(`${base}?role=guest&code=${code.toLowerCase()}`); await wait(60);
    expect(g.msgs[0].t).toBe("hello"); expect(h.msgs.some(m => m.t === "peer" && m.joined)).toBe(true);
    g.ws.send(JSON.stringify({ t: "in", k: ["a"] })); h.ws.send(JSON.stringify({ t: "snap", n: 1 })); await wait(80);
    expect(h.msgs.some(m => m.t === "in")).toBe(true); expect(g.msgs.some(m => m.t === "snap")).toBe(true);
    const g2 = await open(`${base}?role=guest&code=${code}`); await wait(60);
    expect(g2.msgs[0]).toMatchObject({ t: "error", error: "full" });
    const bad = await open(`${base}?role=guest&code=ZZZZZ`); await wait(60);
    expect(bad.msgs[0]).toMatchObject({ error: "no_room" });
    h.ws.close(); await wait(100); expect(roomCount()).toBe(0);
    server.close();
  });
});
