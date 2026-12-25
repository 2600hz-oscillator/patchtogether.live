package protocol

// ChunkAssembler rebuilds PTMF packets from SysEx video chunks (the fallback
// when the WebSocket cannot be used). One packet is assembled per screen at a
// time: a chunk with a new seq abandons the one in progress.
type ChunkAssembler struct {
	// OnPacket receives each complete packet's raw bytes.
	OnPacket func(screen, seq int, packet []byte)
	// OnAbandon is told when a packet is given up incomplete or inconsistent,
	// so the daemon can ack it as dropped.
	OnAbandon func(screen, seq int)
	// MaxChunks bounds a packet. 0 means enough for DefaultMaxFramePayload.
	MaxChunks int

	cur [Screens]*assembly
	// dead is the seq last abandoned per screen (-1: none). Its remaining
	// chunks are ignored, so a packet is never both dropped and delivered.
	dead [Screens]int
	init bool
}

type assembly struct {
	seq, count, have int
	parts            [][]byte
}

func (a *ChunkAssembler) maxChunks() int {
	if a.MaxChunks > 0 {
		return a.MaxChunks
	}
	return (FrameHeaderBytes+DefaultMaxFramePayload)/VideoChunkBytes + 1
}

func (a *ChunkAssembler) drop(screen, seq int) {
	a.cur[screen] = nil
	a.dead[screen] = seq
	if a.OnAbandon != nil {
		a.OnAbandon(screen, seq)
	}
}

// Add takes one decoded KindVideoChunk message.
func (a *ChunkAssembler) Add(m Message) {
	if m.Kind != KindVideoChunk || m.Screen < 0 || m.Screen >= Screens {
		return
	}
	if !a.init {
		a.dead, a.init = [Screens]int{-1, -1}, true
	}
	if m.Seq == a.dead[m.Screen] {
		return
	}
	a.dead[m.Screen] = -1
	c := a.cur[m.Screen]
	if c != nil && c.seq != m.Seq {
		a.drop(m.Screen, c.seq) // a newer frame started: the old one is incomplete
		c = nil
	}
	bad := m.Count < 1 || m.Count > a.maxChunks() || m.Chunk >= m.Count ||
		len(m.Data) > VideoChunkBytes || (m.Chunk < m.Count-1 && len(m.Data) != VideoChunkBytes) ||
		(c != nil && c.count != m.Count)
	if bad {
		a.drop(m.Screen, m.Seq)
		return
	}
	if c == nil {
		c = &assembly{seq: m.Seq, count: m.Count, parts: make([][]byte, m.Count)}
		a.cur[m.Screen] = c
	}
	if c.parts[m.Chunk] == nil {
		c.parts[m.Chunk] = append([]byte{}, m.Data...)
		c.have++
	}
	if c.have < c.count {
		return
	}
	a.cur[m.Screen] = nil
	var packet []byte
	for _, part := range c.parts {
		packet = append(packet, part...)
	}
	if a.OnPacket != nil {
		a.OnPacket(m.Screen, c.seq, packet)
	}
}

// ChunkFrame mirrors chunkMaschineFrame: one PTMF packet as the SysEx video
// chunks that carry it, in order. The daemon never sends these; tests and the
// tools use it.
func ChunkFrame(screen, seq int, packet []byte) [][]byte {
	count := max(1, (len(packet)+VideoChunkBytes-1)/VideoChunkBytes)
	out := make([][]byte, 0, count)
	for i := 0; i < count; i++ {
		slice := packet[min(i*VideoChunkBytes, len(packet)):min((i+1)*VideoChunkBytes, len(packet))]
		m := append([]byte{}, SysexHeader[:]...)
		m = append(m, CmdVideoChunk, byte(screen&0x7f), byte(seq&0x7f),
			byte(i>>7&0x7f), byte(i&0x7f), byte(count>>7&0x7f), byte(count&0x7f))
		m = append(append(m, Pack7(slice)...), 0xf7)
		out = append(out, m)
	}
	return out
}
