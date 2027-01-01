package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func parse(argv []string, input string) (request, error) {
	r, _, err := arguments(argv, strings.NewReader(input))
	if err == nil {
		err = r.prepare()
	}
	return r, err
}
func TestCommands(t *testing.T) {
	if len(commands) != 8 {
		t.Fatal("expected all 8 editor actions")
	}
	for _, test := range []struct {
		argv, key string
		want      any
	}{
		{"list --limit 3", "limit", 3.0},
		{"read --page 2", "view", "page"},
		{"read --page 2 --view images", "view", "images"},
		{"save --revision A", "action", "save"},
		{"edit --revision A --page 1 --step 2 --text 复查", "preview", true},
		{"edit --revision A --page 1 --step 2 --note 复查 --apply", "preview", false},
		{"image --action add --page 2 --slot global --revision R --x 1.2", "x", 1.2},
		{"tool --action materials --quantity 10", "quantity", 10.0},
	} {
		r, e := parse(strings.Fields(test.argv), "")
		if e != nil || r.Args[test.key] != test.want {
			t.Errorf("%s: %v %v", test.argv, r.Args, e)
		}
	}
	r, e := parse([]string{"edit", "--page", "1", "--step", "2", "--note", "复 核", "--text", "A&B", "--revision", "R"}, "")
	b, _ := json.Marshal(r.Args["operations"])
	if e != nil || !strings.Contains(string(b), `"note":"复 核"`) || !strings.Contains(string(b), `"description":"A\u0026B"`) {
		t.Fatal(e, string(b))
	}
	r, e = parse([]string{"read", "--stdin"}, "\ufeff{\"view\":\"pages\"}\n")
	if e != nil || r.Args["view"] != "pages" {
		t.Fatal(e)
	}
	if _, e = parse([]string{"export", "--pdf", t.TempDir() + "/工单 1.pdf"}, ""); e != nil {
		t.Fatal(e)
	}
}
func TestRefuseInvalid(t *testing.T) {
	for _, args := range []string{
		"unlisted", "read --page 0", "read --page 1 --page 2", "read --file relative.sopzip",
		"read --view nope", "read --file=", "read --stdin --view summary", "list --typo",
		"edit --page 1 --step 1 --text test --apply", "edit --revision R --operations []",
		"edit --revision R --page 1 --process A --apply --preview",
		"edit --revision R --page 1 --process A --preview=false",
		"edit --revision R --page 1 --process A --step 1",
		"save --action rollback --revision R --version 1", "image --apply --revision R",
		"tool --action materials --quantity 1.2", "export --output example.pdf --format pdf",
		"batch --files [] --action export", "read --apply", "read --limit 1e309",
		"read --exe bad.exe", "session --file example.sopzip",
	} {
		if _, err := parse(strings.Fields(args), `{"view":"pages"}`); err == nil {
			t.Errorf("accepted %s", args)
		}
	}
	for _, input := range []string{
		`{"revision":"R","operations":[{"op":"metadata","bad":true}]}`,
		`{"revision":"R","operations":[{"op":"other"}]}`,
		`{"revision":"R","operations":[{"op":"page"}],"preview":false}`,
		`{}{}`, `null`, strings.Repeat("a", maxInput+1),
	} {
		if _, e := parse([]string{"edit", "--stdin"}, input); e == nil {
			t.Fatal("invalid edit accepted")
		}
	}
}
