# ADR-021: Shared racks are anonymous and peer-to-peer over WebRTC

- Status: Accepted (owner, 2026-12-18 — the words quoted under "Owner decisions")
- Date: 2026-12-18
- Deciders: project owner
- Tags: multiplayer, transport, auth, deploy, security
- Related: ADR-001 (Yjs/SyncedStore is the patch graph — unchanged; only what
  carries it between people changed)

## Owner decisions (2026-12-18, verbatim)

Bringing the project back up after a multi-month shutdown:

> we are no longer supporting login, although we don't yet need to rip out
> vestigial code. but we're moving away from clerk and fly.io, and instead
> we're going to support multiuser (still up to 4 per area for now) with
> webRTC. any anonymous user can generarate a crypto hash which they can share
> and then other webRTC users can come in. […] use case is "i made a rack and
> then i get a URL and i can share it, up to 3 people can join as collaborators
> and then subsequent people join in view only mode, queued, if a collaborator
> quits then the next-up observer becomes a collaborator"

Asked four design questions (signaling host; peers behind strict firewalls;
rack lifetime; DOOM scope), the owner replied:

> 1 cloudflar, 2 accept for now, 3 - acceptable, 4 - yes but also lets get
> everything besides doom working first, but doom will land witgh tgis MR.

Read as: (1) signaling runs on a Cloudflare Worker we operate; (2) no TURN
relay for now — people behind networks that block direct connections cannot
join; (3) a rack that lives only while someone holding a copy is present is
acceptable; (4) DOOM netcode and specs may change for this work, after
everything else, in the same PR.

## Context

Shared racks used to be: a Clerk login (or an HMAC invite for guests), a
Hocuspocus relay on Fly holding the live Yjs document in process memory, and
snapshots in Neon Postgres. The relay enforced a four-connection cap. All
three services were shut down with the project. An earlier note (2026-05-27)
proposed adding WebRTC *alongside* the relay, keeping the relay as fallback and
persistence anchor; the owner's direction removes the relay entirely, so that
design's three load-bearing assumptions — a fallback transport, server-side
persistence, a server enforcing the cap — no longer hold and are replaced
below.

## Decision

### The link

A shared rack is `/r/<room>#<key>`. Both parts are random and minted in the
sharer's browser (File → Share rack…). The key is in the URL fragment, which
browsers do not send to servers. There is no account and no server-side record
of a rack.

### The rendezvous service (`packages/signal`)

A Cloudflare Worker with one Durable Object per room. It does two things:

- **Seats.** In join order: the first four people are collaborators (the
  creator plus three), everyone after that is an observer in a queue, and a
  freed seat goes to the head of the queue. The creator has no lasting
  privilege; their seat is an ordinary seat. The queue is bounded at twelve
  (an engineering default, not an owner ruling). That bounds seats. It does
  not by itself bound sockets: see Limits.
- **Limits.** Added 2026-12-19 after a review found none beyond the seat
  count (one room accepted 8,000 sockets that never said hello; one observer
  pushed 38,300 messages a second at a collaborator). A room holds at most 24
  sockets and accepts new ones at a bounded rate; a socket that has not said
  hello within ten seconds is closed; a socket that sends a binary, oversize
  or non-JSON frame, or sends faster than its allowance, is closed and its
  seat freed. The numbers live in `packages/signal/src/limits.ts` and are
  engineering defaults. They bound one room. They do not bound how many rooms
  one client opens, which needs a limit by address in front of the Worker.
- **Introductions.** It forwards WebRTC handshake messages between named peers.

It never receives rack data. The handshakes it forwards are sealed (AES-GCM)
with a key derived from the link key and bound to the sender/recipient pair,
so it can neither read nor forge them; because the handshake carries the DTLS
fingerprints, the data channel is end-to-end between holders of the link.
To keep strangers who merely guess a room id from occupying seats, the first
person into an empty room registers a *hash* derived from the key and later
arrivals must present the same hash. An empty room keeps no record at all.

### The transport (`RtcProvider`)

One ordered, reliable data channel per linked pair, carrying the standard Yjs
sync and awareness protocols. Collaborators form a full mesh; an observer
links to every collaborator and to no other observer. It sits behind the
existing `attachProvider()` with the surface the app already used, so modules
that rode awareness — including DOOM's own netcode — run unchanged.

Traffic rules, added 2026-12-20 after a performance review (engineering
choices, not owner rulings; the reasoning is beside the code):

- **Presence is passed on only where it is needed.** Each peer tells its links
  which publishers it hears directly, and a collaborator passes someone else's
  presence change on only to a link that does not. With every link up that is
  nothing; while a link is still opening, or for a pair that cannot connect at
  all, it is what it always was. Document updates are still passed on to every
  other link, because convergence over a partial mesh depends on them.
  (`rtc-wire.ts`, "Passing presence on".)
- **A newcomer is sent the rack once.** It asks one collaborator for what it
  lacks, then the others with the state vector that answer brought, so their
  answers are small. If the one asked goes silent, it asks everyone, as
  before. Observers are never asked: their answers would be discarded.
  Every answer says whether the one answering holds the rack yet. If it does
  not (it joined just before and is still getting it), the newcomer waits on
  it rather than asking another, because that collaborator passes the rack on
  as soon as it has it; it says so, and then the rest are asked. Added
  2026-12-21 after CI run 50812619105 sent an observer the rack twice that
  way. (`rtc-wire.ts`, "Asking for the rack".)
- **Cursors are published at most 20 times a second**, not at display rate.
- **The rendezvous service is probed for the shared clock every 30 s** once
  the estimate has settled, not every second. The keepalive is answered by
  the runtime without waking the room (`worker.ts`, KEEPALIVE). Socket
  reconnects back off to a minute and peer redials to five minutes, both
  with jitter.

### View-only

Enforced by receivers: a collaborator discards document and awareness writes
arriving from a peer the roster calls an observer. The observer's canvas is
also made inert, but that is courtesy; an observer running modified code can
change only its own copy.

### Persistence

The rack lives in the browsers of whoever is present, plus each browser's
IndexedDB replica. If everyone leaves, the link works again only when someone
who has a copy reopens it.

## Consequences

- **No TURN.** Two people who cannot reach each other directly cannot share a
  rack. Updates are forwarded peer-to-peer, so a partially connected mesh still
  converges, but a person who can reach nobody is alone.
- **The seat service is trusted for seats.** A compromised or wrong rendezvous
  service could mis-assign roles. It still could not read or alter a rack.
- **Anyone with the link is a full participant** while a seat is free. There
  is no revocation short of abandoning the link.
- **A wrong-key visitor to an *empty* room gets an empty room**, by design:
  there is nothing to protect and nothing to check against.
- **Observers send nothing**, so they do not appear in presence; the roster is
  how the UI counts them.
- **A dropped connection gives up the seat** unless the same tab reconnects
  before the socket is reaped (it presents its id and a private secret to
  resume). A reload is a new tab and rejoins at the back.
- **View-only is whole-canvas.** An observer cannot pan, zoom or open a module.
- **Peers learn each other's IP addresses**, as with any WebRTC application.

## What is vestigial

Kept in the tree, unsupported, not deployed: `packages/server` (the Hocuspocus
relay), `fly.*.toml`, Clerk sign-in/sign-up/dashboard routes and
`/api/rackspaces`, the Neon schema and its health probe, the invite-secret
machinery. Removed because they could only fail: the relay deploy jobs, the
relay handshake smoke, the database-reachability smoke, the `/r/[id]` server
load.

Update 2026-12-21: `packages/server`, its Dockerfile, the `fly.*.toml` files,
`scripts/sync-secrets.sh` and the relay handshake smoke script were deleted
from the tree. This was a recommendation made during the dependency-upgrade
wave (the relay's leftovers held `@hocuspocus/server` and `@clerk/backend`
behind latest); the owner approved that upgrade list as a whole ("i want all of
them, sequenced sanely"). The Clerk routes went earlier, in v1.5.2.

## Verification

- `packages/signal/src/room.test.ts` — seat arithmetic.
- `e2e/tests/signal-room.spec.ts` — the real Worker over raw sockets: the 4 + 12
  bound, promotion order, key-hash refusal, routing, seat resume.
- `e2e/tests/rack-share.spec.ts` — real WebRTC between browser contexts on the
  real route: share, edit both ways, queue, enforced view-only (negative-
  controlled), promotion, creator leaving, wrong and missing keys, reload.
- Every pre-existing multi-context spec, DOOM multiplayer included, runs on
  this transport.

None of these cross a real network: all peers share one machine. NAT traversal
is unverified by any automated test.

## References

- Tree: `packages/signal/`, `packages/web/src/lib/multiplayer/rtc-provider.ts`,
  `rtc-wire.ts`, `share.ts`, `packages/web/src/routes/r/[id]/`.
- The owner said to test DOOM multiplayer "with collab-attest". No job or task
  by that name exists in the tree (ci.yml records that `collab-attest` was
  deleted); DOOM multiplayer runs in the `collab` CI job. Recorded here as a
  disagreement between prose and tree, not resolved.
