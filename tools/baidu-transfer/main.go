// Inkrail's optional Netdisk transport. JSON lines on the parent process's
// private pipes only. No network listener, credential arguments or token logs.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/qjfoidnh/BaiduPCS-Go/baidupcs"
)

type session struct {
	UID                 uint64
	BDUSS, Stoken       string
	appID               int
	userAgent, panAgent string
}

type profile struct {
	Active   uint64    `json:"baidu_active_uid"`
	Users    []session `json:"baidu_user_list"`
	AppID    int       `json:"appid"`
	Agent    string    `json:"user_agent"`
	PanAgent string    `json:"pan_ua"`
	Proxy    string    `json:"proxy"`
}

func profilePath() string {
	exe := os.Getenv("BAIDUPCS_GO")
	if exe == "" {
		exe = "BaiduPCS-Go"
	}
	if full, err := exec.LookPath(exe); err == nil {
		exe = full
	}
	dir := filepath.Dir(exe)
	const name = "pcs_config.json"
	if override := os.Getenv("BAIDUPCS_GO_CONFIG_DIR"); override != "" {
		if !filepath.IsAbs(override) {
			override = filepath.Join(dir, override)
		}
		return filepath.Join(override, name)
	}
	if filepath.IsAbs(dir) {
		legacy := filepath.Join(dir, name)
		if _, err := os.Stat(legacy); err == nil {
			return legacy
		}
	}
	home := os.Getenv("APPDATA")
	if runtime.GOOS != "windows" {
		base, err := os.UserHomeDir()
		if err != nil {
			return ""
		}
		home = filepath.Join(base, ".config")
	}
	if !filepath.IsAbs(home) {
		return ""
	}
	return filepath.Join(home, "BaiduPCS-Go", name)
}

// Read the active account afresh on every operation. A logout or an account
// switch must never redirect a pending upload to a different drive.
func activeSession(filename string) (session, error) {
	data, err := os.ReadFile(filename)
	var cfg profile
	if err != nil || json.Unmarshal(data, &cfg) != nil || cfg.AppID <= 0 || cfg.Active == 0 {
		return session{}, errLogin
	}
	if cfg.Proxy != "" {
		return session{}, errLegacy
	}
	for _, u := range cfg.Users {
		if u.UID == cfg.Active && u.BDUSS != "" {
			u.appID, u.userAgent, u.panAgent = cfg.AppID, cfg.Agent, cfg.PanAgent
			return u, nil
		}
	}
	return session{}, errLogin
}

var (
	errLogin     = errors.New("login")
	errLegacy    = errors.New("legacy")
	errAccount   = errors.New("account")
	errInvalid   = errors.New("invalid")
	errNetwork   = errors.New("network")
	errIntegrity = errors.New("integrity")
	errChanged   = errors.New("changed")
)

type remoteError int

func (e remoteError) Error() string { return fmt.Sprintf("remote:%d", int(e)) }
func remoteCode(code int) error {
	if code == 0 {
		return errNetwork
	}
	return remoteError(code)
}
func stopRedirect(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }

func pooledTransport() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.MaxIdleConns = 48
	t.DialContext = (&net.Dialer{Timeout: 6 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	t.MaxIdleConnsPerHost = 12
	t.MaxConnsPerHost = 16
	t.IdleConnTimeout = 75 * time.Second
	t.TLSHandshakeTimeout = 7 * time.Second
	t.ResponseHeaderTimeout = 20 * time.Second
	return t
}

type engine struct {
	profile   string
	transport http.RoundTripper
	upload    *uploader
	reads     linkCache
}

// Use the same authenticated signing SDK as the existing client. Give each
// request its own cookie jar, and share only the verified TLS connection pool.
func (e *engine) links(s session, remote string) ([]string, error) {
	pcs := baidupcs.NewPCS(s.appID, s.BDUSS)
	pcs.SetUID(s.UID)
	pcs.SetHTTPS(true)
	if s.panAgent != "" {
		pcs.SetPanUserAgent(s.panAgent)
	}
	c := pcs.GetClient()
	c.SetKeepAlive(true)
	c.Client.Transport = e.transport
	c.Client.CheckRedirect = stopRedirect
	c.Client.Timeout = 12 * time.Second
	info, failure := pcs.LocateDownload(remote)
	if failure != nil {
		return nil, remoteCode(failure.GetRemoteErrCode())
	}
	links := make([]string, 0, len(info.URLs))
	for _, item := range info.URLs {
		if item.Encrypt == 0 {
			links = append(links, item.URL)
		}
	}
	if len(links) == 0 {
		return nil, errNetwork
	}
	return links, nil
}

type command struct {
	ID                         int
	Op, Account, Remote, Local string
	Offset, Length             int64
}
type result struct {
	ID      int      `json:"id"`
	Account string   `json:"account,omitempty"`
	Links   []string `json:"links,omitempty"`
	Error   string   `json:"error,omitempty"`
	Data    []byte   `json:"data,omitempty"`
	Size    int64    `json:"size,omitempty"`
}

func validRemote(p string) bool {
	return (strings.HasPrefix(p, "/inkrail-open/") || p == "/inkrail-open") && path.Clean(p) == p && !strings.ContainsAny(p, "\\\r\n\x00")
}

func (e *engine) execute(ctx context.Context, cmd command) (result, error) {
	out := result{ID: cmd.ID}
	s, err := activeSession(e.profile)
	if err != nil {
		return out, err
	}
	uid := strconv.FormatUint(s.UID, 10)
	if cmd.Op == "account" {
		out.Account = uid
		return out, nil
	}
	if uid != cmd.Account {
		return out, errAccount
	}
	if !validRemote(cmd.Remote) {
		return out, errInvalid
	}
	switch cmd.Op {
	case "links":
		out.Links, err = e.links(s, cmd.Remote)
	case "range":
		out.Data, out.Size, err = e.readRange(ctx, s, cmd.Remote, cmd.Offset, cmd.Length)
	case "mkdir":
		err = e.upload.mkdir(ctx, s, cmd.Remote)
	case "upload":
		if !filepath.IsAbs(cmd.Local) || filepath.Base(cmd.Local) != path.Base(cmd.Remote) {
			return out, errInvalid
		}
		err = e.upload.file(ctx, s, cmd.Local, cmd.Remote)
	default:
		return out, errInvalid
	}
	return out, err
}

func safeFailure(err error) string {
	switch err {
	case errLogin, errInvalid, errLegacy, errAccount, errNetwork, errIntegrity, errChanged:
		return err.Error()
	}
	var code remoteError
	if errors.As(err, &code) {
		return code.Error()
	}
	return "network"
}

func (e *engine) serve(input io.Reader, output io.Writer) {
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 4096), 256<<10)
	enc := json.NewEncoder(output)
	var mu sync.Mutex
	slots := make(chan struct{}, 24)
	for scanner.Scan() {
		var cmd command
		if json.Unmarshal(scanner.Bytes(), &cmd) != nil || cmd.ID <= 0 {
			continue
		}
		slots <- struct{}{}
		go func(c command) {
			defer func() { <-slots }()
			out, err := e.execute(context.Background(), c)
			if err != nil {
				out = result{ID: c.ID, Error: safeFailure(err)}
			}
			mu.Lock()
			defer mu.Unlock()
			if enc.Encode(out) != nil {
				os.Exit(1)
			}
		}(cmd)
	}
}

func main() {
	t := pooledTransport()
	e := engine{profile: profilePath(), transport: t, upload: newUploader(t)}
	e.serve(os.Stdin, os.Stdout)
}
