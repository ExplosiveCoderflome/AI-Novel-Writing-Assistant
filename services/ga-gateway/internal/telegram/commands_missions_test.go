package telegram

import "testing"

func TestParseDoArgsSupportsHermesAgyAndLocal(t *testing.T) {
	w, p := parseDoArgs("hermes 写一个 hello.txt")
	if w != "hermes" || p != "写一个 hello.txt" {
		t.Fatalf("unexpected hermes parse: worker=%q prompt=%q", w, p)
	}
	w, p = parseDoArgs("agy: check unit tests")
	if w != "agy" || p != "check unit tests" {
		t.Fatalf("unexpected agy parse: worker=%q prompt=%q", w, p)
	}
	w, p = parseDoArgs("纯本地: 总结机密备忘录")
	if w != "local-4090" || p != "纯本地: 总结机密备忘录" {
		t.Fatalf("unexpected local parse: worker=%q prompt=%q", w, p)
	}
	w, p = parseDoArgs("整理本周待办")
	if w != "auto" || p != "整理本周待办" {
		t.Fatalf("unexpected auto parse: worker=%q prompt=%q", w, p)
	}
	a, w, p := parseDoArgsWithAlias("@xagent hermes 总结笔记")
	if a != "xagent" || w != "hermes" || p != "总结笔记" {
		t.Fatalf("unexpected alias parse: alias=%q worker=%q prompt=%q", a, w, p)
	}
}

func TestSendDocumentToOwnerBlocksThirdParty(t *testing.T) {
	cli := NewClient(Config{BotToken: "tok", OwnerChatID: 12345})
	if err := cli.SendDocumentToOwner(99999, "nonexistent.txt", "cap"); err != ErrThirdPartySendBlocked {
		t.Fatalf("expected ErrThirdPartySendBlocked, got %v", err)
	}
}
