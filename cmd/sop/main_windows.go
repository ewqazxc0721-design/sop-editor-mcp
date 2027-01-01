package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"unicode/utf8"
)

const usage = `SOP CLI 1.15.0 · Windows x64
sop list                               查看当前文档、可用目录及文件
sop read --view pages                  读取各页，返回 revision
sop read --page 1                      读取第 1 页，包括隐藏页
sop edit --revision R --page 1 --process "终检"
sop edit --revision R --page 1 --step 2 --text "核对标签"
sop save --revision R                  保存活动文档，首次请用 --action saveAs --output 绝对路径
sop export --pdf "D:\SOP\查看.pdf"     也可用 --pptx、--xlsx、--quick 或 --research
sop image --input "标注.json"           图片操作
sop tool --action materials --quantity 10
sop batch --stdin                       批量预览，核对后用相同参数及 confirmation 提交
sop session                             每行一条 JSON 命令，直到输入结束
sop schema [命令]                       查看 JSON 参数定义

默认操作唯一的活动窗口。文件用 --file 绝对路径，未运行时使用配套后台引擎。
可用 --exe 指定编辑器。参数也可从 --stdin 或 --input 文件读取 UTF-8 JSON。
edit 和 image 默认预览，用最新的 revision 替换 R，核对后加 --apply 提交。
文件修改可指定全新 --output 保留原件。活动文档修改后须另行保存。
`

func partial(b json.RawMessage) bool {
	var report struct{ Results []struct{ Error string } }
	if json.Unmarshal(b, &report) != nil {
		return true
	}
	for _, row := range report.Results {
		if row.Error != "" {
			return true
		}
	}
	return false
}

func parseLine(line []byte) (request, error) {
	var req request
	if !utf8.Valid(line) {
		return req, errors.New("需要 UTF-8 JSON")
	}
	d := json.NewDecoder(bytes.NewReader(bytes.TrimPrefix(line, []byte("\xef\xbb\xbf"))))
	d.DisallowUnknownFields()
	if d.Decode(&req) != nil || d.Decode(new(any)) != io.EOF {
		return req, errors.New("每行需要一个 JSON 对象，包括 command、args 和可选的 apply")
	}
	return req, nil
}

func session(in io.Reader, out io.Writer, c *client) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 4096), maxInput)
	writer := json.NewEncoder(out)
	rejected := false
	for scanner.Scan() {
		if len(bytes.TrimSpace(scanner.Bytes())) == 0 {
			continue
		}
		r, err := parseLine(scanner.Bytes())
		var data json.RawMessage
		if err == nil {
			data, err = c.execute(r)
		}
		if err == nil && (r.Command == "batch" || r.Command == "sop_batch") && partial(data) {
			err = errors.New("批量操作部分失败，请检查 results")
		}
		reply := object{"ok": err == nil}
		if err != nil {
			reply["error"] = err.Error()
			rejected = true
		}
		if data != nil {
			reply["result"] = data
		}
		if e := writer.Encode(reply); e != nil {
			return e
		}
	}
	if e := scanner.Err(); e != nil {
		return e
	}
	if rejected {
		return errors.New("会话中有未完成的请求，详情见各条回复")
	}
	return nil
}
func run(argv []string, stdin io.Reader, stdout io.Writer) error {
	if len(argv) == 0 || argv[0] == "help" || argv[0] == "--help" || argv[0] == "-h" {
		_, err := io.WriteString(stdout, usage)
		return err
	}
	if argv[0] == "--version" || argv[0] == "version" {
		return json.NewEncoder(stdout).Encode(object{"version": version})
	}
	if argv[0] == "schema" || argv[0] == "--tools" {
		if len(argv) == 1 {
			_, e := stdout.Write(schemaJSON)
			return e
		}
		t, ok := commands[strings.TrimPrefix(argv[1], "sop_")]
		if !ok || len(argv) != 2 {
			return errors.New("用法 sop schema [命令]")
		}
		var all []json.RawMessage
		if e := json.Unmarshal(schemaJSON, &all); e != nil {
			return e
		}
		for _, v := range all {
			var x tool
			if json.Unmarshal(v, &x) == nil && x.Name == t.Name {
				return json.NewEncoder(stdout).Encode(v)
			}
		}
	}
	req, exe, err := arguments(argv, stdin)
	if err != nil {
		return err
	}
	c := client{exe: exe}
	if req.Command == "session" {
		return session(stdin, stdout, &c)
	}
	raw, err := c.execute(req)
	if err != nil {
		return err
	}
	if _, e := fmt.Fprintln(stdout, string(raw)); e != nil {
		return e
	}
	if req.Command == "batch" && partial(raw) {
		return errors.New("批量操作部分失败，请检查 results")
	}
	return nil
}
func main() {
	if err := run(os.Args[1:], os.Stdin, os.Stdout); err != nil {
		json.NewEncoder(os.Stderr).Encode(object{"error": err.Error()})
		os.Exit(1)
	}
}
