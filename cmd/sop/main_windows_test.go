package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSessionFailsClosed(t *testing.T) {
	t.Setenv("SOP_AI_HOME", t.TempDir())
	var out bytes.Buffer
	err := run([]string{"session"}, strings.NewReader("invalid\n"+`{"command":"read","args":{},"exe":"C:/other.exe"}`+"\n"+`{"command":"read"}`+"\n"), &out)
	if err == nil || strings.Count(out.String(), `"ok":false`) != 3 {
		t.Fatal(err, out.String())
	}
	if !partial([]byte(`{"results":[{},{"error":"partial"}]}`)) || partial([]byte(`{"results":[{}]}`)) {
		t.Fatal("batch status")
	}
}
func TestAmbiguousOrInvalidSession(t *testing.T) {
	root := t.TempDir()
	t.Setenv("SOP_AI_HOME", root)
	folder := filepath.Join(root, "SOP-Editor-AI")
	if err := os.Mkdir(folder, 0700); err != nil {
		t.Fatal(err)
	}
	for n := 0; n < 2; n++ {
		ep := endpoint{ID: randomHex(16), Key: randomHex(32), PID: uint32(os.Getpid())}
		b, _ := json.Marshal(ep)
		name := filepath.Join(folder, ep.ID+".json")
		if err := os.WriteFile(name, b, 0600); err != nil {
			t.Fatal(err)
		}
		got, err := current()
		if n == 0 && (got != ep || err != nil) {
			t.Fatal("missing session", err)
		}
		if n == 1 && (err == nil || !strings.Contains(err.Error(), "多个")) {
			t.Fatal("multiple editors must be rejected")
		}
	}
}
