package link

import "testing"

func TestOriginAllowlist(t *testing.T) {
	p := NewOriginPolicy([]string{"https://studio.example"})
	allowed := []string{
		"https://patchtogether.live",
		"https://dev.patchtogether.live",
		"https://autotest.patchtogether.live",
		"https://pr-1.patchtogether-live-autotest.pages.dev",
		"https://pr-2497.patchtogether-live-autotest.pages.dev",
		"http://localhost:5173",
		"http://127.0.0.1:4173",
		"https://studio.example",
	}
	for _, o := range allowed {
		if ok, why := p.Allow(o); !ok {
			t.Errorf("%s refused: %s", o, why)
		}
	}
	refused := []string{
		"",
		"null",
		"https://patchtogether.live.evil.com",
		"https://evil.com/https://patchtogether.live",
		"https://patchtogether.live:8443",
		"http://patchtogether.live",
		"https://www.patchtogether.live",
		"https://evilpatchtogether.live",
		"https://pr-1.patchtogether-live-autotest.pages.dev.evil.com",
		"https://pr-.patchtogether-live-autotest.pages.dev",
		"https://pr-1a.patchtogether-live-autotest.pages.dev",
		"https://vrt-pr-1.patchtogether-live-autotest.pages.dev",
		"https://x.pr-1.patchtogether-live-autotest.pages.dev",
		"https://pr-1.patchtogether-live-autotest.pages.dev/",
		"http://pr-1.patchtogether-live-autotest.pages.dev",
		"https://patchtogether-live-autotest.pages.dev",
		"http://localhost",
		"https://localhost:5173",
		"http://localhost:5173.evil.com",
		"http://localhost.evil.com:5173",
		"http://127.0.0.1",
		"http://127.0.0.1:123456",
		"http://127.0.0.2:5173",
		"https://studio.example.evil.com",
		"HTTPS://PATCHTOGETHER.LIVE",
	}
	for _, o := range refused {
		ok, why := p.Allow(o)
		if ok {
			t.Errorf("%q allowed", o)
		}
		if why == "" {
			t.Errorf("%q refused without a reason", o)
		}
	}
}

func TestExtraOriginsAreExactNotPrefixes(t *testing.T) {
	p := NewOriginPolicy([]string{"https://a.example", ""})
	if ok, _ := p.Allow("https://a.example.evil.com"); ok {
		t.Fatal("an extra origin matched as a prefix")
	}
	if ok, _ := p.Allow(""); ok {
		t.Fatal("an empty extra origin let a missing Origin through")
	}
}
