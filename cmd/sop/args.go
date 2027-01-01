package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The editor transport and the MCP adapter use the same tool arguments.
//
//go:generate node ../../tests/generate-schema.js
//go:embed schema.json
var schemaJSON []byte

const version = "1.15.0"
const maxInput = 1024 * 1024

type object = map[string]any
type schema struct {
	Type                 string
	Properties           map[string]schema
	Required             []string
	Enum                 []string
	Minimum              *float64
	Items                *schema
	MaxItems             int
	AdditionalProperties *bool
}
type tool struct {
	Name, Description string
	InputSchema       schema
}

var commands = map[string]tool{}

func init() {
	var tools []tool
	if err := json.Unmarshal(schemaJSON, &tools); err != nil {
		panic(err)
	}
	for _, t := range tools {
		commands[strings.TrimPrefix(t.Name, "sop_")] = t
	}
}

func validate(s schema, value any, name string) error {
	valid := false
	switch s.Type {
	case "string":
		str, ok := value.(string)
		valid = ok && (len(s.Enum) == 0 || slices.Contains(s.Enum, str))
	case "number", "integer":
		n, ok := value.(float64)
		valid = ok && !math.IsInf(n, 0) && !math.IsNaN(n) && (s.Type != "integer" || (math.Trunc(n) == n && math.Abs(n) <= 9007199254740991)) && (s.Minimum == nil || n >= *s.Minimum)
	case "boolean":
		_, valid = value.(bool)
	case "object":
		obj, ok := value.(object)
		if !ok {
			break
		}
		for _, key := range s.Required {
			if _, exists := obj[key]; !exists {
				return fmt.Errorf("缺少 %s.%s", name, key)
			}
		}
		for key, item := range obj {
			spec, known := s.Properties[key]
			if !known {
				if s.AdditionalProperties != nil && !*s.AdditionalProperties {
					return fmt.Errorf("未知参数 %s.%s", name, key)
				}
				continue
			}
			if err := validate(spec, item, name+"."+key); err != nil {
				return err
			}
		}
		valid = true
	case "array":
		items, ok := value.([]any)
		if !ok || len(items) == 0 || (s.MaxItems > 0 && len(items) > s.MaxItems) {
			break
		}
		for i, item := range items {
			if err := validate(*s.Items, item, fmt.Sprintf("%s[%d]", name, i)); err != nil {
				return err
			}
		}
		valid = true
	}
	if !valid {
		return fmt.Errorf("参数 %s 不符合要求，使用 sop schema 查看定义", name)
	}
	return nil
}

type request struct {
	Command string `json:"command"`
	Args    object `json:"args"`
	Apply   bool   `json:"apply"`
}

func put(o object, k string, v any) error {
	if _, found := o[k]; found {
		return fmt.Errorf("参数 %s 重复", k)
	}
	o[k] = v
	return nil
}

func readObject(r io.Reader) (object, error) {
	b, err := io.ReadAll(io.LimitReader(r, maxInput+1))
	if err != nil {
		return nil, err
	}
	if len(b) > maxInput {
		return nil, errors.New("输入不能超过 1 MiB")
	}
	b = bytes.TrimPrefix(b, []byte("\xef\xbb\xbf"))
	var o object
	if !utf8.Valid(b) || json.Unmarshal(b, &o) != nil || o == nil {
		return nil, errors.New("请提供一个 UTF-8 JSON 对象")
	}
	return o, nil
}

func arguments(argv []string, stdin io.Reader) (req request, exe string, err error) {
	if len(argv) == 0 {
		return req, "", errors.New("缺少命令，请使用 sop help")
	}
	cmd := strings.TrimPrefix(argv[0], "sop_")
	spec, known := commands[cmd]
	if !known && cmd != "session" {
		return req, "", fmt.Errorf("未知命令 %q，请使用 sop help", cmd)
	}
	a, short := object{}, object{}
	req = request{Command: cmd, Args: a}
	seen := map[string]bool{}
	for i := 1; i < len(argv); i++ {
		opt := argv[i]
		if !strings.HasPrefix(opt, "--") {
			return req, "", fmt.Errorf("预期选项，收到 %q", opt)
		}
		k, val, attached := strings.Cut(opt[2:], "=")
		if seen[k] {
			return req, "", fmt.Errorf("重复选项 --%s", k)
		}
		seen[k] = true
		if cmd == "session" && k != "exe" {
			return req, "", errors.New("session 只接收 --exe，操作参数通过标准输入传入")
		}
		prop, exists := spec.InputSchema.Properties[k]
		isEditShortcut := cmd == "edit" && slices.Contains([]string{"page", "step", "text", "note", "process"}, k)
		isExportShortcut := cmd == "export" && slices.Contains([]string{"pdf", "pptx", "xlsx", "quick", "research"}, k)
		if !(exists || isEditShortcut || isExportShortcut || slices.Contains([]string{"stdin", "input", "exe", "apply"}, k)) {
			return req, "", fmt.Errorf("未知选项 --%s", k)
		}
		boolean := prop.Type == "boolean" || k == "apply" || k == "stdin"
		if !attached {
			if boolean {
				val = "true"
			} else {
				if i+1 >= len(argv) || strings.HasPrefix(argv[i+1], "--") {
					return req, "", fmt.Errorf("--%s 缺少值", k)
				}
				i++
				val = argv[i]
			}
		}
		switch {
		case k == "apply":
			if val != "true" || (cmd != "edit" && cmd != "image") {
				return req, "", errors.New("--apply 仅用于确认 edit 或 image")
			}
			req.Apply = true
		case k == "exe":
			if !filepath.IsAbs(val) {
				return req, "", errors.New("--exe 需要程序的绝对路径")
			}
			exe = val
		case k == "stdin" || k == "input":
			if seen["stdin"] && seen["input"] {
				return req, "", errors.New("--stdin 与 --input 只能选一个")
			}
			r := stdin
			if k == "input" {
				f, e := os.Open(val)
				if e != nil {
					return req, "", e
				}
				defer f.Close()
				r = f
			} else if val != "true" {
				return req, "", errors.New("用 --stdin 读取 JSON")
			}
			fields, e := readObject(r)
			if e != nil {
				return req, "", e
			}
			for key, v := range fields {
				if e := put(a, key, v); e != nil {
					return req, "", e
				}
			}
		case isExportShortcut:
			if err = put(a, "format", k); err == nil {
				err = put(a, "output", val)
			}
		case isEditShortcut:
			var parsed any = val
			if k == "page" || k == "step" {
				n, e := strconv.ParseUint(val, 10, 31)
				if e != nil || n == 0 {
					return req, "", fmt.Errorf("--%s 从 1 开始", k)
				}
				parsed = float64(n)
			}
			short[k] = parsed
		default:
			var parsed any = val
			if prop.Type != "string" {
				if prop.Type == "array" && k == "fields" && !strings.HasPrefix(val, "[") {
					fields := []any{}
					for _, s := range strings.Split(val, ",") {
						fields = append(fields, strings.TrimSpace(s))
					}
					parsed = fields
				} else if json.Unmarshal([]byte(val), &parsed) != nil {
					return req, "", fmt.Errorf("--%s 需要 %s 类型的 JSON 值", k, prop.Type)
				}
			}
			err = put(a, k, parsed)
		}
		if err != nil {
			return req, "", err
		}
	}
	if len(short) > 0 {
		if short["page"] == nil {
			return req, "", errors.New("请指定 --page")
		}
		op := object{"page": short["page"]}
		if short["process"] != nil && len(short) == 2 {
			op["op"] = "page"
			op["set"] = object{"processName": short["process"]}
		} else if short["step"] != nil && short["process"] == nil && (short["text"] != nil || short["note"] != nil) {
			change := object{}
			if v, ok := short["text"]; ok {
				change["description"] = v
			}
			if v, ok := short["note"]; ok {
				change["note"] = v
			}
			op["op"] = "step"
			op["index"] = short["step"]
			op["set"] = change
		} else {
			return req, "", errors.New("请指定 --process 或 --step 配合 --text/--note")
		}
		if err = put(a, "operations", []any{op}); err != nil {
			return req, "", err
		}
	}
	return req, exe, nil
}

// Prepare the same parameters for one-shot and persistent commands.
// A false preview alone must never turn a dry-run into a write.
func (r *request) prepare() error {
	r.Command = strings.TrimPrefix(r.Command, "sop_")
	spec, ok := commands[r.Command]
	if !ok {
		return fmt.Errorf("未知命令 %q", r.Command)
	}
	if r.Args == nil {
		r.Args = object{}
	}
	a := r.Args
	if r.Apply && r.Command != "edit" && r.Command != "image" {
		return errors.New("apply 仅用于 edit 或 image")
	}
	switch r.Command {
	case "read":
		if _, found := a["view"]; !found && a["page"] != nil {
			a["view"] = "page"
		}
	case "save":
		if _, found := a["action"]; !found {
			a["action"] = "save"
		}
	case "edit", "image":
		if p, found := a["preview"]; found && p != !r.Apply {
			return errors.New("预览与提交参数冲突。修改必须显式传入 --apply 和 revision")
		}
		a["preview"] = !r.Apply
	}
	if err := validate(spec.InputSchema, a, r.Command); err != nil {
		return err
	}
	for _, k := range []string{"file", "output", "image", "bomFile", "directory", "revision", "confirmation"} {
		if v, ok := a[k].(string); ok && strings.TrimSpace(v) == "" {
			return fmt.Errorf("%s 不能为空", k)
		}
	}
	for _, k := range []string{"file", "output", "image", "bomFile", "directory"} {
		if v, ok := a[k].(string); ok && !filepath.IsAbs(v) {
			return fmt.Errorf("%s 必须使用绝对路径", k)
		}
	}
	for _, k := range []string{"files", "outputs", "images"} {
		if arr, ok := a[k].([]any); ok {
			for _, v := range arr {
				if !filepath.IsAbs(v.(string)) {
					return fmt.Errorf("%s 必须使用绝对路径", k)
				}
			}
		}
	}
	if r.Command == "batch" {
		if a["action"] == "edit" && a["operations"] == nil {
			return errors.New("批量修改需要 operations")
		}
		if a["action"] == "export" && (a["format"] == nil || a["outputs"] == nil) {
			return errors.New("批量导出需要 format 和 outputs")
		}
	}
	if r.Command == "save" && a["action"] == "rollback" && (a["confirm"] != true || a["version"] == nil) {
		return errors.New("回滚需要 --version 和 --confirm")
	}
	return nil
}
