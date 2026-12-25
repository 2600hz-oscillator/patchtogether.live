package link

import (
	"bufio"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"time"
)

// Client is a minimal WebSocket client for tests and the ptm-send tool. It
// sends what a browser page would: masked binary messages with an Origin.
type Client struct {
	c  net.Conn
	br *bufio.Reader
}

// Dial opens ws://host:port/path with the given Origin header ("" sends none).
// It returns the HTTP status the server answered with when it refuses.
func Dial(rawURL, origin string) (*Client, int, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, 0, err
	}
	if u.Scheme != "ws" {
		return nil, 0, fmt.Errorf("only ws:// is supported, got %q", u.Scheme)
	}
	c, err := net.DialTimeout("tcp", u.Host, 5*time.Second)
	if err != nil {
		return nil, 0, err
	}
	var nonce [16]byte
	_, _ = rand.Read(nonce[:])
	key := base64.StdEncoding.EncodeToString(nonce[:])
	path := u.RequestURI()
	req := fmt.Sprintf("GET %s HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n", path, u.Host, key)
	if origin != "" {
		req += "Origin: " + origin + "\r\n"
	}
	if _, err := c.Write([]byte(req + "\r\n")); err != nil {
		_ = c.Close()
		return nil, 0, err
	}
	br := bufio.NewReader(c)
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		_ = c.Close()
		return nil, 0, err
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		_ = c.Close()
		return nil, resp.StatusCode, fmt.Errorf("server answered %s", resp.Status)
	}
	sum := sha1.Sum([]byte(key + wsGUID))
	if resp.Header.Get("Sec-WebSocket-Accept") != base64.StdEncoding.EncodeToString(sum[:]) {
		_ = c.Close()
		return nil, resp.StatusCode, fmt.Errorf("bad Sec-WebSocket-Accept")
	}
	return &Client{c: c, br: br}, resp.StatusCode, nil
}

// SendFrame sends one frame with the given opcode and FIN bit, masked.
func (cl *Client) SendFrame(op byte, fin bool, payload []byte) error {
	b0 := op
	if fin {
		b0 |= 0x80
	}
	hdr := []byte{b0}
	switch n := len(payload); {
	case n < 126:
		hdr = append(hdr, 0x80|byte(n))
	case n <= 0xffff:
		hdr = append(hdr, 0x80|126, byte(n>>8), byte(n))
	default:
		var ext [8]byte
		binary.BigEndian.PutUint64(ext[:], uint64(n))
		hdr = append(append(hdr, 0x80|127), ext[:]...)
	}
	var mask [4]byte
	_, _ = rand.Read(mask[:])
	hdr = append(hdr, mask[:]...)
	body := make([]byte, len(payload))
	for i, c := range payload {
		body[i] = c ^ mask[i&3]
	}
	_, err := cl.c.Write(append(hdr, body...))
	return err
}

// SendBinary sends one whole binary message.
func (cl *Client) SendBinary(payload []byte) error { return cl.SendFrame(0x2, true, payload) }

// ReadFrame reads one (unmasked) server frame.
func (cl *Client) ReadFrame(timeout time.Duration) (op byte, payload []byte, err error) {
	_ = cl.c.SetReadDeadline(time.Now().Add(timeout))
	var h [2]byte
	if _, err = io.ReadFull(cl.br, h[:]); err != nil {
		return
	}
	op = h[0] & 0x0f
	n := int(h[1] & 0x7f)
	switch n {
	case 126:
		var ext [2]byte
		if _, err = io.ReadFull(cl.br, ext[:]); err != nil {
			return
		}
		n = int(binary.BigEndian.Uint16(ext[:]))
	case 127:
		var ext [8]byte
		if _, err = io.ReadFull(cl.br, ext[:]); err != nil {
			return
		}
		n = int(binary.BigEndian.Uint64(ext[:]))
	}
	payload = make([]byte, n)
	_, err = io.ReadFull(cl.br, payload)
	return
}

// Close closes the connection without a close handshake.
func (cl *Client) Close() error { return cl.c.Close() }
