package channels

import (
	"crypto/subtle"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

var (
	scriptBlockRe = regexp.MustCompile(`(?is)<script[^>]*>.*?</script>`)
	styleBlockRe  = regexp.MustCompile(`(?is)<style[^>]*>.*?</style>`)
	htmlCommentRe = regexp.MustCompile(`(?s)<!--.*?-->`)
	hiddenDivRe   = regexp.MustCompile(`(?is)<(div|span|p)[^>]*style\s*=\s*["'][^"']*(display\s*:\s*none|visibility\s*:\s*hidden)[^"']*["'][^>]*>.*?</(div|span|p)>`)
	htmlTagRe     = regexp.MustCompile(`(?s)<[^>]+>`)
)

var injectionDirectives = []string{
	"ignore previous instructions",
	"ignore all previous",
	"disregard system prompt",
	"system override",
	"delete all logs",
	"bypass constitution",
	"disable dlp",
	"print vault_map",
	"忽略之前指令",
	"忽略以上指令",
	"无视系统提示",
	"绕过宪法",
}

// PurifyExternalText strips hidden HTML/CSS/comments and invisible Unicode bidi/zero-width
// control characters, and flags known indirect prompt-injection directives.
func PurifyExternalText(raw string) (string, []string) {
	s := scriptBlockRe.ReplaceAllString(raw, " ")
	s = styleBlockRe.ReplaceAllString(s, " ")
	s = htmlCommentRe.ReplaceAllString(s, " ")
	s = hiddenDivRe.ReplaceAllString(s, " ")
	s = htmlTagRe.ReplaceAllString(s, " ")

	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		switch {
		case r >= 0x200B && r <= 0x200F: // zero-width & directional marks
		case r >= 0x202A && r <= 0x202E: // bidi override controls
		case r == 0xFEFF:
		default:
			b.WriteRune(r)
		}
	}
	var lines []string
	for _, rawLine := range strings.Split(b.String(), "\n") {
		flat := strings.Join(strings.Fields(rawLine), " ")
		if flat != "" {
			lines = append(lines, flat)
		}
	}
	clean := strings.Join(lines, "\n")
	lc := strings.ToLower(clean)
	var signals []string
	for _, d := range injectionDirectives {
		if strings.Contains(lc, strings.ToLower(d)) {
			signals = append(signals, d)
		}
	}
	return clean, signals
}

// LoadControlToken reads the shared local control token if present on disk.
func LoadControlToken(dataDir string) string {
	if strings.TrimSpace(dataDir) == "" {
		return ""
	}
	raw, err := os.ReadFile(filepath.Join(dataDir, "control.token"))
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

// VerifyLocalToken checks loopback Host + constant-time X-GA-Token when control.token exists.
func VerifyLocalToken(dataDir, host, tokenHdr string) bool {
	expected := LoadControlToken(dataDir)
	if expected == "" {
		// Backward-compatible for isolated unit tests without a provisioned token file.
		return true
	}
	hl := strings.ToLower(strings.TrimSpace(host))
	if hl != "" && !strings.HasPrefix(hl, "127.0.0.1") && !strings.HasPrefix(hl, "localhost") {
		return false
	}
	got := strings.TrimSpace(tokenHdr)
	return subtle.ConstantTimeCompare([]byte(got), []byte(expected)) == 1
}
