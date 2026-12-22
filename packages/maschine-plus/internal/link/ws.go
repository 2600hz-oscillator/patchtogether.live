package link

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"patchtogether.live/maschine-plus/internal/protocol"
)

// Path is where the video socket lives.
const Path = "/ptm"

// DefaultPort is the agreed port: ws://192.168.99.1:7177/ptm.
const DefaultPort = 7177

// Server accepts video sockets. It implements the server half of RFC 6455
// that a browser needs: no extensions, no subprotocols.
type Server struct {
	Origins *OriginPolicy
	// OnFrame receives every complete PTMF packet, from any connection. The
	// payload is only valid during the call.
	OnFrame func(h protocol.FrameHeader, payload []byte)
	Log     *log.Logger
	// MaxMessage bounds one WebSocket message. 0 means 4 MiB.
	MaxMessage int

	mu    sync.Mutex
	conns int
}

const wsGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

// Connections is the number of open sockets.
func (s *Server) Connections() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.conns
}

func (s *Server) logf(format string, args ...any) {
	if s.Log != nil {
		s.Log.Printf(format, args...)
	}
}

func headerHas(h http.Header, name, token string) bool {
	for _, v := range h.Values(name) {
		for _, part := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(part), token) {
				return true
			}
		}
	}
	return false
}

// ServeHTTP upgrades a GET on Path to a WebSocket.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != Path {
		http.NotFound(w, r)
		return
	}
	origin := r.Header.Get("Origin")
	if ok, why := s.Origins.Allow(origin); !ok {
		s.logf("video: refused a socket from %s: %s", r.RemoteAddr, why)
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if r.Method != http.MethodGet || !headerHas(r.Header, "Connection", "upgrade") ||
		!headerHas(r.Header, "Upgrade", "websocket") || key == "" {
		http.Error(w, "a WebSocket upgrade is required", http.StatusBadRequest)
		return
	}
	if r.Header.Get("Sec-WebSocket-Version") != "13" {
		w.Header().Set("Sec-WebSocket-Version", "13")
		http.Error(w, "WebSocket version 13 is required", http.StatusUpgradeRequired)
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "cannot upgrade", http.StatusInternalServerError)
		return
	}
	conn, rw, err := hj.Hijack()
	if err != nil {
		return
	}
	_ = conn.SetDeadline(time.Time{}) // the socket lives as long as the page
	sum := sha1.Sum([]byte(key + wsGUID))
	accept := base64.StdEncoding.EncodeToString(sum[:])
	_, err = fmt.Fprintf(rw, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", accept)
	if err == nil {
		err = rw.Flush()
	}
	if err != nil {
		_ = conn.Close()
		return
	}
	s.mu.Lock()
	s.conns++
	s.mu.Unlock()
	s.logf("video: socket open from %s (%s)", r.RemoteAddr, origin)
	err = s.serve(conn, rw.Reader)
	s.mu.Lock()
	s.conns--
	s.mu.Unlock()
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, net.ErrClosed) {
		s.logf("video: socket from %s closed: %v", r.RemoteAddr, err)
	} else {
		s.logf("video: socket from %s closed", r.RemoteAddr)
	}
}

type wsConn struct {
	c  net.Conn
	mu sync.Mutex
}

func (w *wsConn) send(op byte, payload []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	hdr := []byte{0x80 | op}
	switch n := len(payload); {
	case n < 126:
		hdr = append(hdr, byte(n))
	case n <= 0xffff:
		hdr = append(hdr, 126, byte(n>>8), byte(n))
	default:
		hdr = append(hdr, 127, 0, 0, 0, 0, byte(n>>24), byte(n>>16), byte(n>>8), byte(n))
	}
	_ = w.c.SetWriteDeadline(time.Now().Add(5 * time.Second))
	if _, err := w.c.Write(append(hdr, payload...)); err != nil {
		return err
	}
	return nil
}

func (s *Server) maxMessage() int {
	if s.MaxMessage > 0 {
		return s.MaxMessage
	}
	return 4 << 20
}

// serve reads frames until the peer closes. Every binary message is fed to a
// per-connection PTMF stream, which also copes with a packet split across
// messages or several in one.
func (s *Server) serve(c net.Conn, br *bufio.Reader) error {
	defer c.Close()
	ws := &wsConn{c: c}
	stream := protocol.FrameStream{OnFrame: s.OnFrame}
	var msg []byte
	var msgOp byte
	for {
		fin, op, payload, err := readFrame(br, s.maxMessage())
		if err != nil {
			if errors.Is(err, errTooBig) || errors.Is(err, errProtocol) {
				_ = ws.send(0x8, closePayload(1009, err.Error()))
			}
			return err
		}
		switch op {
		case 0x8: // close
			_ = ws.send(0x8, payload[:min(len(payload), 2)])
			return nil
		case 0x9: // ping
			if err := ws.send(0xA, payload); err != nil {
				return err
			}
			continue
		case 0xA: // pong
			continue
		case 0x0: // continuation
			if msgOp == 0 {
				return errProtocol
			}
			if len(msg)+len(payload) > s.maxMessage() {
				_ = ws.send(0x8, closePayload(1009, "message too big"))
				return errTooBig
			}
			msg = append(msg, payload...)
		case 0x1, 0x2:
			if msgOp != 0 {
				return errProtocol
			}
			msgOp = op
			msg = append(msg[:0], payload...)
		default:
			return errProtocol
		}
		if !fin {
			continue
		}
		if msgOp == 0x2 {
			_, _ = stream.Write(msg)
		}
		msgOp = 0
		msg = msg[:0]
	}
}

var (
	errTooBig   = errors.New("message too big")
	errProtocol = errors.New("websocket protocol error")
)

func closePayload(code uint16, reason string) []byte {
	b := make([]byte, 2, 2+len(reason))
	binary.BigEndian.PutUint16(b, code)
	return append(b, reason...)
}

// readFrame reads one client frame, which must be masked.
func readFrame(r *bufio.Reader, max int) (fin bool, op byte, payload []byte, err error) {
	var h [2]byte
	if _, err = io.ReadFull(r, h[:]); err != nil {
		return
	}
	fin = h[0]&0x80 != 0
	if h[0]&0x70 != 0 {
		err = errProtocol // no extensions were negotiated
		return
	}
	op = h[0] & 0x0f
	if h[1]&0x80 == 0 {
		err = errProtocol // RFC 6455 5.1: a client must mask
		return
	}
	n := int64(h[1] & 0x7f)
	switch n {
	case 126:
		var ext [2]byte
		if _, err = io.ReadFull(r, ext[:]); err != nil {
			return
		}
		n = int64(binary.BigEndian.Uint16(ext[:]))
	case 127:
		var ext [8]byte
		if _, err = io.ReadFull(r, ext[:]); err != nil {
			return
		}
		u := binary.BigEndian.Uint64(ext[:])
		if u > uint64(max) {
			err = errTooBig
			return
		}
		n = int64(u)
	}
	if op >= 0x8 && n > 125 {
		err = errProtocol
		return
	}
	if n > int64(max) {
		err = errTooBig
		return
	}
	var mask [4]byte
	if _, err = io.ReadFull(r, mask[:]); err != nil {
		return
	}
	payload = make([]byte, n)
	if _, err = io.ReadFull(r, payload); err != nil {
		return
	}
	for i := range payload {
		payload[i] ^= mask[i&3]
	}
	return
}
