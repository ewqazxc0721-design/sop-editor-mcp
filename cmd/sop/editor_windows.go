package main

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

type endpoint struct {
	ID  string `json:"id"`
	Key string `json:"key"`
	PID uint32 `json:"pid"`
}
type client struct {
	exe    string
	worker endpoint
	done   chan struct{}
}

func live(pid uint32) (bool, error) {
	const limitedQuery = 0x1000
	h, e := syscall.OpenProcess(limitedQuery, false, pid)
	if errors.Is(e, syscall.Errno(87)) {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	defer syscall.CloseHandle(h)
	var code uint32
	e = syscall.GetExitCodeProcess(h, &code)
	return code == 259, e
}

func current() (record endpoint, err error) {
	base := os.Getenv("SOP_AI_HOME")
	if base == "" {
		base = os.Getenv("LOCALAPPDATA")
	}
	if base == "" {
		base, err = os.UserHomeDir()
		if err != nil {
			return record, err
		}
	}
	dir := filepath.Join(base, "SOP-Editor-AI")
	files, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return record, nil
	}
	if err != nil {
		return record, err
	}
	for _, f := range files {
		name := f.Name()
		if len(name) != 37 || !strings.HasSuffix(name, ".json") {
			continue
		}
		if _, err := hex.DecodeString(name[:32]); err != nil {
			continue
		}
		if !f.Type().IsRegular() {
			return record, errors.New("异常的编辑器会话记录，请重新打开编辑器")
		}
		b, e := os.ReadFile(filepath.Join(dir, name))
		if errors.Is(e, os.ErrNotExist) {
			continue
		}
		if e != nil {
			return record, e
		}
		var item endpoint
		if json.Unmarshal(b, &item) != nil || item.ID != name[:32] || item.PID == 0 || len(item.Key) != 64 {
			return record, errors.New("会话记录未就绪，请等编辑器启动完成")
		}
		if _, e = hex.DecodeString(item.Key); e != nil {
			return record, errors.New("无效的编辑器会话")
		}
		running, e := live(item.PID)
		if e != nil {
			return record, fmt.Errorf("无法确认编辑器状态: %w", e)
		}
		if !running {
			continue
		}
		if record.PID != 0 {
			return record, errors.New("检测到多个编辑器窗口，请只保留目标窗口")
		}
		record = item
	}
	return record, nil
}

var pipeOwner = syscall.NewLazyDLL("kernel32.dll").NewProc("GetNamedPipeServerProcessId")

func connect(ep endpoint) (*os.File, error) {
	// Fixed local pipe name, identify the serving process before sending data.
	name, e := syscall.UTF16PtrFromString(`\\.\pipe\sop-ai-` + ep.ID)
	if e != nil {
		return nil, e
	}
	const securityIdentification = 0x00110000
	h, e := syscall.CreateFile(name, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_EXISTING, securityIdentification, 0)
	if e != nil {
		return nil, e
	}
	var pid uint32
	ok, _, _ := pipeOwner.Call(uintptr(h), uintptr(unsafe.Pointer(&pid)))
	if ok == 0 || pid != ep.PID {
		syscall.CloseHandle(h)
		return nil, errors.New("编辑器进程已切换，请重新连接")
	}
	return os.NewFile(uintptr(h), "editor"), nil
}

type response struct {
	Value json.RawMessage `json:"value"`
	Error string          `json:"error"`
}

func send(ep endpoint, name string, args object, timeout time.Duration) (json.RawMessage, error) {
	data, e := json.Marshal(object{"key": ep.Key, "tool": name, "args": args})
	if e != nil {
		return nil, e
	}
	if len(data) >= maxInput {
		return nil, errors.New("请求过大，请拆分操作")
	}
	pipe, e := connect(ep)
	if e != nil {
		return nil, fmt.Errorf("连接编辑器失败: %w", e)
	}
	// Only connection failures during startup may be retried. An interrupted
	// command could have committed, so never send a mutation a second time.
	done := make(chan response, 1)
	go func() {
		defer pipe.Close()
		incomplete := response{Error: "连接中断或结果过大，请回读状态并缩小查询范围"}
		if _, e := pipe.Write(append(data, '\n')); e != nil {
			done <- incomplete
			return
		}
		raw, e := bufio.NewReader(io.LimitReader(pipe, 4<<20)).ReadBytes('\n')
		var result response
		if e != nil || json.Unmarshal(raw, &result) != nil || (result.Error == "" && len(result.Value) == 0) {
			done <- incomplete
			return
		}
		done <- result
	}()
	select {
	case res := <-done:
		if res.Error != "" {
			return nil, errors.New(res.Error)
		}
		return res.Value, nil
	case <-time.After(timeout):
		return nil, errors.New("编辑器响应超时，请先回读状态，勿重复提交")
	}
}

func randomHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}
func locate(override string) (string, error) {
	if override == "" {
		override = os.Getenv("SOP_EDITOR_EXE")
	}
	if override == "" {
		self, e := os.Executable()
		if e != nil {
			return "", e
		}
		dir := filepath.Dir(self)
		if strings.EqualFold(filepath.Base(dir), "bin") {
			dir = filepath.Dir(dir)
		}
		override = filepath.Join(dir, "SOP编辑器快速版.exe")
	}
	info, e := os.Stat(override)
	if !filepath.IsAbs(override) || !strings.EqualFold(filepath.Ext(override), ".exe") || e != nil || !info.Mode().IsRegular() {
		return "", errors.New("请打开编辑器，或用 --exe 指定已安装的 SOP编辑器快速版.exe 绝对路径")
	}
	return override, nil
}

func (c *client) start() (endpoint, error) {
	if c.done != nil {
		select {
		case <-c.done:
			c.done = nil
		default:
			return c.worker, nil
		}
	}
	exe, e := locate(c.exe)
	if e != nil {
		return endpoint{}, e
	}
	ep := endpoint{ID: randomHex(16), Key: randomHex(32)}
	cmd := exec.Command(exe, "--sop-ai-worker")
	cmd.Dir = filepath.Dir(exe)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	for _, s := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(s), "ELECTRON_RUN_AS_NODE=") {
			cmd.Env = append(cmd.Env, s)
		}
	}
	cmd.Env = append(cmd.Env, "SOP_AI_WORKER_ID="+ep.ID, "SOP_AI_WORKER_KEY="+ep.Key, "SOP_AI_PARENT="+strconv.Itoa(os.Getpid()))
	if e = cmd.Start(); e != nil {
		return ep, e
	}
	ep.PID = uint32(cmd.Process.Pid)
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	until := time.Now().Add(25 * time.Second)
	for time.Now().Before(until) {
		select {
		case <-done:
			return ep, errors.New("后台编辑器未能启动，请检查程序版本和路径")
		default:
		}
		if _, e = send(ep, "ping", object{}, time.Second); e == nil {
			c.worker = ep
			c.done = done
			return ep, nil
		}
		time.Sleep(15 * time.Millisecond)
	}
	return ep, fmt.Errorf("后台编辑器启动超时: %w", e)
}
func (c *client) execute(r request) (json.RawMessage, error) {
	if err := r.prepare(); err != nil {
		return nil, err
	}
	ep, e := current()
	if e != nil {
		return nil, e
	}
	if ep.PID == 0 {
		if r.Command != "list" && r.Command != "batch" && r.Args["file"] == nil {
			return nil, errors.New("无活动文档，请打开编辑器或指定 --file 绝对路径")
		}
		ep, e = c.start()
		if e != nil {
			return nil, e
		}
	}
	return send(ep, "sop_"+r.Command, r.Args, 180*time.Second)
}
