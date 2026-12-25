// Package link is the video plane's transport: a WebSocket endpoint that a
// browser page reaches at ws://192.168.99.1:7177/ptm over the Maschine+'s USB
// Ethernet gadget, carrying one 'PTMF' packet per binary message.
package link

import (
	"fmt"
	"regexp"
)

// The pages that may connect, by exact origin. Browsers send the Origin of the
// page that opened the socket, so this keeps other sites the user has open
// from drawing on the device. The device has no firewall, and LNA's
// permission prompt is per site, so this is the daemon's own check.
var defaultOrigins = []string{
	"https://patchtogether.live",
	"https://dev.patchtogether.live",
	"https://autotest.patchtogether.live",
}

var originPatterns = []*regexp.Regexp{
	// PR previews: exactly pr-<digits> on the autotest Pages project.
	regexp.MustCompile(`^https://pr-[0-9]+\.patchtogether-live-autotest\.pages\.dev$`),
	// Local development and tests, on an explicit port.
	regexp.MustCompile(`^http://localhost:[0-9]{1,5}$`),
	regexp.MustCompile(`^http://127\.0\.0\.1:[0-9]{1,5}$`),
}

// OriginPolicy decides which Origin headers may open the socket.
type OriginPolicy struct {
	exact map[string]bool
}

// NewOriginPolicy is the default allowlist plus extra exact origins.
func NewOriginPolicy(extra []string) *OriginPolicy {
	p := &OriginPolicy{exact: map[string]bool{}}
	for _, o := range defaultOrigins {
		p.exact[o] = true
	}
	for _, o := range extra {
		if o != "" {
			p.exact[o] = true
		}
	}
	return p
}

// Allow reports whether origin may connect, and why not when it may not.
func (p *OriginPolicy) Allow(origin string) (bool, string) {
	if origin == "" {
		return false, "no Origin header (only a browser page on an allowed site may connect)"
	}
	if p.exact[origin] {
		return true, ""
	}
	for _, re := range originPatterns {
		if re.MatchString(origin) {
			return true, ""
		}
	}
	return false, fmt.Sprintf("origin %q is not on the allowlist (add it with --allow-origin)", origin)
}
