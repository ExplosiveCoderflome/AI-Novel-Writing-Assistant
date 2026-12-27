package channels

import (
	"bufio"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// ImapConfig configures the Constitution-3 read-only IMAP observer and Drafts-only appender.
type ImapConfig struct {
	Host             string
	Port             int
	User             string
	Pass             string
	Mailbox          string
	DraftsFolder     string
	PollIntervalSecs int
	UseTLS           bool // Defaults to true when loaded from env
}

// LoadImapConfigFromEnv loads optional IMAP settings from GA_IMAP_* env vars.
func LoadImapConfigFromEnv() (ImapConfig, bool) {
	host := strings.TrimSpace(os.Getenv("GA_IMAP_HOST"))
	user := strings.TrimSpace(os.Getenv("GA_IMAP_USER"))
	pass := os.Getenv("GA_IMAP_PASS")
	if host == "" || user == "" || pass == "" {
		return ImapConfig{}, false
	}
	port := 993
	if p, err := strconv.Atoi(strings.TrimSpace(os.Getenv("GA_IMAP_PORT"))); err == nil && p > 0 {
		port = p
	}
	mailbox := strings.TrimSpace(os.Getenv("GA_IMAP_MAILBOX"))
	if mailbox == "" {
		mailbox = "INBOX"
	}
	drafts := strings.TrimSpace(os.Getenv("GA_IMAP_DRAFTS_FOLDER"))
	if drafts == "" {
		drafts = "Drafts"
	}
	interval := 300
	if s, err := strconv.Atoi(strings.TrimSpace(os.Getenv("GA_IMAP_POLL_SECS"))); err == nil && s >= 30 {
		interval = s
	}
	return ImapConfig{
		Host:             host,
		Port:             port,
		User:             user,
		Pass:             pass,
		Mailbox:          mailbox,
		DraftsFolder:     drafts,
		PollIntervalSecs: interval,
		UseTLS:           true,
	}, true
}

// ImapReadOnlyClient implements strictly read-only EXAMINE + FETCH and Drafts-only APPEND.
// No SMTP, SELECT, STORE, DELETE, or EXPUNGE methods exist by constitutional design.
type ImapReadOnlyClient struct {
	cfg     ImapConfig
	dataDir string
}

// NewImapReadOnlyClient constructs a read-only IMAP client.
func NewImapReadOnlyClient(cfg ImapConfig, dataDir string) *ImapReadOnlyClient {
	if cfg.Port <= 0 {
		cfg.Port = 993
	}
	if strings.TrimSpace(cfg.Mailbox) == "" {
		cfg.Mailbox = "INBOX"
	}
	if strings.TrimSpace(cfg.DraftsFolder) == "" {
		cfg.DraftsFolder = "Drafts"
	}
	return &ImapReadOnlyClient{cfg: cfg, dataDir: dataDir}
}

func (c *ImapReadOnlyClient) dial() (net.Conn, *bufio.Reader, error) {
	addr := net.JoinHostPort(c.cfg.Host, strconv.Itoa(c.cfg.Port))
	var conn net.Conn
	var err error
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	if c.cfg.UseTLS {
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, &tls.Config{ServerName: c.cfg.Host, MinVersion: tls.VersionTLS12})
	} else {
		conn, err = dialer.Dial("tcp", addr)
	}
	if err != nil {
		return nil, nil, err
	}
	_ = conn.SetDeadline(time.Now().Add(20 * time.Second))
	r := bufio.NewReader(conn)
	// Consume server greeting.
	if _, err := r.ReadString('\n'); err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	return conn, r, nil
}

func imapCmd(conn net.Conn, r *bufio.Reader, tag, cmd string) ([]string, error) {
	if _, err := fmt.Fprintf(conn, "%s %s\r\n", tag, cmd); err != nil {
		return nil, err
	}
	var lines []string
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			if errors.Is(err, io.EOF) {
				break
			}
			return lines, err
		}
		trimmed := strings.TrimRight(line, "\r\n")
		lines = append(lines, trimmed)
		if strings.HasPrefix(trimmed, tag+" ") {
			if !strings.HasPrefix(trimmed, tag+" OK") {
				return lines, fmt.Errorf("imap command '%s' failed: %s", tag, trimmed)
			}
			return lines, nil
		}
	}
	return lines, errors.New("imap connection closed before tagged response")
}

type imapCursor struct {
	SeenUIDs map[string]bool `json:"seen_uids"`
}

func (c *ImapReadOnlyClient) loadCursor() imapCursor {
	cur := imapCursor{SeenUIDs: make(map[string]bool)}
	p := filepath.Join(c.dataDir, "imap_cursor.json")
	raw, err := os.ReadFile(p)
	if err != nil {
		return cur
	}
	_ = json.Unmarshal(raw, &cur)
	if cur.SeenUIDs == nil {
		cur.SeenUIDs = make(map[string]bool)
	}
	return cur
}

func (c *ImapReadOnlyClient) saveCursor(cur imapCursor) {
	if strings.TrimSpace(c.dataDir) == "" {
		return
	}
	_ = os.MkdirAll(c.dataDir, 0o700)
	if raw, err := json.MarshalIndent(cur, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(c.dataDir, "imap_cursor.json"), raw, 0o600)
	}
}

func imapQuote(s string) string {
	esc := strings.ReplaceAll(s, `\`, `\\`)
	esc = strings.ReplaceAll(esc, `"`, `\"`)
	return `"` + esc + `"`
}

// PollRecent opens Mailbox strictly via EXAMINE (read-only) and persists tainted observations.
func (c *ImapReadOnlyClient) PollRecent(limit int) ([]ObservedEvent, error) {
	if limit <= 0 {
		limit = 10
	}
	conn, r, err := c.dial()
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	if _, err := imapCmd(conn, r, "A1", fmt.Sprintf("LOGIN %s %s", imapQuote(c.cfg.User), imapQuote(c.cfg.Pass))); err != nil {
		return nil, err
	}
	// Constitution 3: EXAMINE is strictly read-only.
	if _, err := imapCmd(conn, r, "A2", fmt.Sprintf("EXAMINE %s", imapQuote(c.cfg.Mailbox))); err != nil {
		return nil, err
	}
	searchLines, err := imapCmd(conn, r, "A3", "UID SEARCH ALL")
	if err != nil {
		return nil, err
	}

	var uids []string
	for _, l := range searchLines {
		if strings.HasPrefix(l, "* SEARCH") {
			rest := strings.TrimSpace(strings.TrimPrefix(l, "* SEARCH"))
			if rest != "" {
				uids = strings.Fields(rest)
			}
		}
	}
	if len(uids) > limit {
		uids = uids[len(uids)-limit:]
	}

	cur := c.loadCursor()
	var events []ObservedEvent
	seq := 4
	for _, uid := range uids {
		if cur.SeenUIDs[uid] {
			continue
		}
		tag := fmt.Sprintf("A%d", seq)
		seq++
		lines, fErr := imapCmd(conn, r, tag, fmt.Sprintf("UID FETCH %s (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])", uid))
		if fErr != nil {
			continue
		}
		from, subj := parseImapHeaders(lines)
		ev, oErr := ObservePayload("imap", from, subj, fmt.Sprintf("UID=%s From=%s Subject=%s", uid, from, subj))
		if oErr != nil {
			continue
		}
		if err := appendObservation(c.dataDir, ev); err == nil {
			cur.SeenUIDs[uid] = true
			events = append(events, ev)
		}
	}
	_, _ = imapCmd(conn, r, fmt.Sprintf("A%d", seq), "LOGOUT")
	c.saveCursor(cur)
	return events, nil
}

// AppendDraft writes an RFC 5322 draft message into DraftsFolder using IMAP APPEND (\Draft).
// Never sends external email (Constitution 3).
func (c *ImapReadOnlyClient) AppendDraft(subject, to, body string) error {
	subj := strings.TrimSpace(subject)
	if !strings.HasPrefix(strings.ToLower(subj), "re:") {
		subj = "Re: " + subj
	}
	msg := fmt.Sprintf(
		"Subject: %s\r\nTo: %s\r\nX-GA-Policy: DRAFT_ONLY_NO_SEND\r\nDate: %s\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n%s\r\n",
		subj,
		strings.TrimSpace(to),
		time.Now().UTC().Format(time.RFC1123Z),
		body,
	)

	conn, r, err := c.dial()
	if err != nil {
		return err
	}
	defer conn.Close()

	if _, err := imapCmd(conn, r, "D1", fmt.Sprintf("LOGIN %s %s", imapQuote(c.cfg.User), imapQuote(c.cfg.Pass))); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(conn, "D2 APPEND %s (\\Draft) {%d}\r\n", imapQuote(c.cfg.DraftsFolder), len(msg)); err != nil {
		return err
	}
	cont, err := r.ReadString('\n')
	if err != nil || !strings.HasPrefix(cont, "+") {
		return fmt.Errorf("imap APPEND continuation rejected: %s (%v)", strings.TrimSpace(cont), err)
	}
	if _, err := conn.Write([]byte(msg + "\r\n")); err != nil {
		return err
	}
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return err
		}
		trimmed := strings.TrimRight(line, "\r\n")
		if strings.HasPrefix(trimmed, "D2 ") {
			if !strings.HasPrefix(trimmed, "D2 OK") {
				return fmt.Errorf("imap APPEND failed: %s", trimmed)
			}
			break
		}
	}
	_, _ = imapCmd(conn, r, "D3", "LOGOUT")
	return nil
}

func parseImapHeaders(lines []string) (from, subject string) {
	for _, l := range lines {
		lo := strings.ToLower(strings.TrimSpace(l))
		if strings.HasPrefix(lo, "from:") {
			from = strings.TrimSpace(l[strings.Index(l, ":")+1:])
		} else if strings.HasPrefix(lo, "subject:") {
			subject = strings.TrimSpace(l[strings.Index(l, ":")+1:])
		}
	}
	if from == "" {
		from = "unknown"
	}
	if subject == "" {
		subject = "(no subject)"
	}
	return from, subject
}
