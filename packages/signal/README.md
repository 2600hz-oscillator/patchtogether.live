# @patchtogether.live/signal

The WebRTC rendezvous service for shared racks. A Cloudflare Worker with one
Durable Object per room. See [ADR-021](../../docs/adr/021-anonymous-shared-racks-over-webrtc.md)
for why it exists and what it is trusted with.

It does two things: hands out seats in join order (four collaborators, then a
queue of observers), and forwards WebRTC handshakes between named peers. It
never receives rack data and cannot read the handshakes it forwards.

```sh
flox activate -- task signal:dev          # ws://localhost:1236, wrangler's local runtime
flox activate -- npm test -w packages/signal
```

- `src/room.ts` — seat arithmetic, pure.
- `src/worker.ts` — the Worker and the `Room` Durable Object; the wire protocol
  is documented at the top of the file.
- `wrangler.toml` — one environment per tier. Deployed only by
  `.github/scripts/deploy-signal.sh`, from the web deploy jobs.

The Worker is exercised for real (over raw WebSockets, and by browsers doing
WebRTC through it) in `e2e/tests/signal-room.spec.ts` and
`e2e/tests/rack-share.spec.ts`.
