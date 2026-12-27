package channels

import (
	"bufio"
	"fmt"
	"net"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func TestImapReadOnlyPollAndDraftAppend(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()

	var mu sync.Mutex
	var cmds []string
	var sawAppendBody bool

	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				r := bufio.NewReader(c)
				_, _ = fmt.Fprintf(c, "* OK Mock IMAP ready\r\n")
				for {
					line, err := r.ReadString('\n')
					if err != nil {
						return
					}
					trimmed := strings.TrimRight(line, "\r\n")
					mu.Lock()
					cmds = append(cmds, trimmed)
					mu.Unlock()
					parts := strings.SplitN(trimmed, " ", 2)
					if len(parts) < 2 {
						continue
					}
					tag, rest := parts[0], strings.ToUpper(parts[1])
					switch {
					case strings.HasPrefix(rest, "LOGIN"):
						_, _ = fmt.Fprintf(c, "%s OK LOGIN done\r\n", tag)
					case strings.HasPrefix(rest, "EXAMINE"):
						_, _ = fmt.Fprintf(c, "* FLAGS (\\Seen)\r\n%s OK [READ-ONLY] EXAMINE ok\r\n", tag)
					case strings.HasPrefix(rest, "UID SEARCH"):
						_, _ = fmt.Fprintf(c, "* SEARCH 101\r\n%s OK SEARCH ok\r\n", tag)
					case strings.HasPrefix(rest, "UID FETCH"):
						_, _ = fmt.Fprintf(c, "* 1 FETCH (BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {52}\r\nFrom: alice@example.com\r\nSubject: Status Update\r\n\r\n)\r\n%s OK FETCH ok\r\n", tag)
					case strings.HasPrefix(rest, "APPEND"):
						_, _ = fmt.Fprintf(c, "+ Ready for literal data\r\n")
						// Read literal lines until blank-terminated CRLF
						var body strings.Builder
						for {
							bline, berr := r.ReadString('\n')
							if berr != nil {
								break
							}
							body.WriteString(bline)
							if strings.Contains(body.String(), "X-GA-Policy: DRAFT_ONLY_NO_SEND") && strings.Contains(bline, "Draft body") {
								mu.Lock()
								sawAppendBody = true
								mu.Unlock()
								break
							}
						}
						_, _ = fmt.Fprintf(c, "%s OK APPEND completed\r\n", tag)
					case strings.HasPrefix(rest, "LOGOUT"):
						_, _ = fmt.Fprintf(c, "* BYE\r\n%s OK LOGOUT\r\n", tag)
						return
					default:
						_, _ = fmt.Fprintf(c, "%s BAD unsupported %s\r\n", tag, rest)
					}
				}
			}(conn)
		}
	}()

	host, portStr, _ := net.SplitHostPort(ln.Addr().String())
	port, _ := strconv.Atoi(portStr)
	dir := t.TempDir()
	cli := NewImapReadOnlyClient(ImapConfig{
		Host:         host,
		Port:         port,
		User:         "owner",
		Pass:         "app-pass",
		Mailbox:      "INBOX",
		DraftsFolder: "Drafts",
		UseTLS:       false,
	}, dir)

	events, err := cli.PollRecent(5)
	if err != nil {
		t.Fatalf("PollRecent: %v", err)
	}
	if len(events) != 1 || !events[0].Tainted || events[0].Sender != "alice@example.com" {
		t.Fatalf("unexpected events: %+v", events)
	}

	// Second poll must deduplicate via cursor.
	events2, err := cli.PollRecent(5)
	if err != nil {
		t.Fatalf("PollRecent 2: %v", err)
	}
	if len(events2) != 0 {
		t.Fatalf("expected 0 duplicate events, got %d", len(events2))
	}

	if err := cli.AppendDraft("Status Update", "alice@example.com", "Draft body text"); err != nil {
		t.Fatalf("AppendDraft: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if !sawAppendBody {
		t.Fatalf("mock IMAP did not receive DRAFT_ONLY_NO_SEND draft body")
	}
	for _, cmd := range cmds {
		u := strings.ToUpper(cmd)
		if strings.Contains(u, "EXPUNGE") || strings.Contains(u, "STORE ") || strings.Contains(u, "SELECT ") {
			t.Fatalf("forbidden mutating IMAP command issued: %s", cmd)
		}
	}
}
