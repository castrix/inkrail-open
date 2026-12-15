package main

import (
	"bytes"
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	controlHost = "pcs.baidu.com"
	panHost     = "pan.baidu.com"
	pcsFile     = "/rest/2.0/pcs/file"
	maxPiece    = 4 << 20
)

var (
	allowedUpload = regexp.MustCompile(`^[a-z0-9-]+\.pcs\.baidu\.com$`)
	plainHash     = regexp.MustCompile(`^[a-fA-F0-9]{32}$`)
)

type receipt struct {
	Path string      `json:"path"`
	Size int64       `json:"size"`
	MD5  string      `json:"md5"`
	ID   json.Number `json:"fs_id"`
}
type reply struct {
	receipt
	Code       int     `json:"error_code"`
	Errno      int     `json:"errno"`
	ReturnType int     `json:"return_type"`
	UploadID   string  `json:"uploadid"`
	Info       receipt `json:"info"`
	Servers    []struct {
		Server string `json:"server"`
	} `json:"servers"`
}

type destination struct {
	host       string
	inFlight   int
	samples    int
	seconds    float64
	retryAfter time.Time
}
type uploader struct {
	http         *http.Client
	slots        chan struct{}
	mu           sync.Mutex
	destinations []*destination
	expires      time.Time
	discovering  chan struct{}
}

func newUploader(t http.RoundTripper) *uploader {
	return &uploader{http: &http.Client{Transport: t, CheckRedirect: stopRedirect}, slots: make(chan struct{}, 8)}
}

// Keep secrets on the trusted control and upload hosts. Never follow a redirect
// carrying an account cookie, and never return remote response bodies to the UI.
func (u *uploader) request(ctx context.Context, s session, method, host, route string, query url.Values, contentType string, body io.Reader, length int64) (reply, error) {
	var r reply
	if host != controlHost && host != panHost && !allowedUpload.MatchString(host) {
		return r, errInvalid
	}
	target := url.URL{Scheme: "https", Host: host, Path: route, RawQuery: query.Encode()}
	req, err := http.NewRequestWithContext(ctx, method, target.String(), body)
	if err != nil {
		return r, errInvalid
	}
	req.ContentLength = length
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	req.AddCookie(&http.Cookie{Name: "BDUSS", Value: s.BDUSS})
	if host == panHost && s.Stoken != "" {
		req.AddCookie(&http.Cookie{Name: "STOKEN", Value: s.Stoken})
	}
	agent := s.userAgent
	if host == panHost && s.panAgent != "" {
		agent = s.panAgent
	}
	if agent != "" {
		req.Header.Set("User-Agent", agent)
	}
	res, err := u.http.Do(req)
	if err != nil {
		return r, errNetwork
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return r, errNetwork
	}
	parse := json.Unmarshal(data, &r)
	if r.Code != 0 {
		return r, remoteCode(r.Code)
	}
	if r.Errno != 0 {
		return r, remoteCode(r.Errno)
	}
	if res.StatusCode == 429 || (res.StatusCode >= 300 && res.StatusCode < 500) {
		return r, remoteError(res.StatusCode)
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 || parse != nil {
		return r, errNetwork
	}
	return r, nil
}
func query(s session, method string) url.Values {
	return url.Values{"app_id": {strconv.Itoa(s.appID)}, "method": {method}}
}
func (u *uploader) mkdir(ctx context.Context, s session, dir string) error {
	ctx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	q := query(s, "mkdir")
	q.Set("path", dir)
	r, err := u.request(ctx, s, "POST", controlHost, pcsFile, q, "", nil, 0)
	if err == remoteError(31061) {
		return nil
	}
	if err != nil {
		return err
	}
	if r.Path != dir {
		return errIntegrity
	}
	return nil
}

func (u *uploader) discover(ctx context.Context, s session) []*destination {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	q := query(s, "locateupload")
	q.Set("upload_version", "2.0")
	r, _ := u.request(ctx, s, "GET", controlHost, pcsFile, q, "", nil, 0)
	var candidates []*destination
	for _, v := range r.Servers {
		target, err := url.Parse(v.Server)
		if err != nil || target.Scheme != "https" || target.User != nil || !allowedUpload.MatchString(target.Host) {
			continue
		}
		if !slices.ContainsFunc(candidates, func(d *destination) bool { return d.host == target.Host }) {
			candidates = append(candidates, &destination{host: target.Host})
		}
		if len(candidates) >= 4 {
			break
		}
	}
	return candidates
}

// Resolve Baidu's own regional upload servers once per pool, without making
// other transfers wait for a failed host or multiplying discovery requests.
func (u *uploader) prepare(ctx context.Context, s session) {
	u.mu.Lock()
	if time.Now().Before(u.expires) {
		u.mu.Unlock()
		return
	}
	if wait := u.discovering; wait != nil {
		u.mu.Unlock()
		<-wait
		return
	}
	u.discovering = make(chan struct{})
	u.mu.Unlock()
	hosts := u.discover(ctx, s)
	u.mu.Lock()
	defer u.mu.Unlock()
	u.expires = time.Now().Add(10 * time.Minute)
	if len(hosts) == 0 {
		hosts = []*destination{{host: controlHost}}
		u.expires = time.Now().Add(time.Minute)
	}
	u.destinations = hosts
	close(u.discovering)
	u.discovering = nil
}

func (u *uploader) pick(avoid string) *destination {
	u.mu.Lock()
	defer u.mu.Unlock()
	var best *destination
	bestTime := 0.0
	for i, d := range u.destinations {
		seconds := d.seconds
		if d.samples == 0 {
			seconds = 0.35
		}
		cost := seconds * (1 + 0.4*float64(d.inFlight))
		// Later hosts in the provider's list can be distant backups.
		// Prefer the two regional choices unless they stall or fail.
		if i >= 2 {
			cost += 20
		}
		if time.Now().Before(d.retryAfter) {
			cost += 300
		}
		if d.host == avoid {
			cost += 600
		}
		if best == nil || cost < bestTime {
			best = d
			bestTime = cost
		}
	}
	best.inFlight++
	return best
}
func (u *uploader) observe(d *destination, start time.Time, size int, err error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	d.inFlight--
	if err != nil {
		if errors.Is(err, errNetwork) || err == remoteError(31233) {
			d.retryAfter = time.Now().Add(30 * time.Second)
		}
		return
	}
	// Normalize mixed file sizes while preserving round-trip cost for small covers.
	value := time.Since(start).Seconds() / (1 + float64(size)/(1<<20))
	if d.samples == 0 {
		d.seconds = value
	} else {
		d.seconds = d.seconds*.7 + value*.3
	}
	d.samples++
	d.retryAfter = time.Time{}
}

func checksum(b []byte) string { sum := md5.Sum(b); return hex.EncodeToString(sum[:]) }
func checkReceipt(r receipt, remote string, size int64, digest string) error {
	if r.Path != remote || r.Size != size || r.ID == "" || r.ID == "0" {
		return errIntegrity
	}
	// Some Netdisk replies contain opaque, non-hex digests. Never accept a
	// mismatch when the server does supply a standard checksum.
	if digest != "" && plainHash.MatchString(r.MD5) && !strings.EqualFold(r.MD5, digest) {
		return errIntegrity
	}
	return nil
}

// Send framing and file separately to keep memory bounded even for large ZIPs.
func (u *uploader) part(ctx context.Context, s session, route string, q url.Values, data []byte) (reply, error) {
	var framing bytes.Buffer
	writer := multipart.NewWriter(&framing)
	if _, err := writer.CreateFormFile("file", "file"); err != nil {
		return reply{}, errInvalid
	}
	prefix := framing.Len()
	if err := writer.Close(); err != nil {
		return reply{}, errInvalid
	}
	header, footer := framing.Bytes()[:prefix], framing.Bytes()[prefix:]
	length := int64(framing.Len() + len(data))
	var avoid string
	for attempt := 0; attempt < 2; attempt++ {
		target := u.pick(avoid)
		start := time.Now()
		timeout := 12 * time.Second
		if len(data) > 512<<10 {
			timeout = 35 * time.Second
		}
		partCtx, cancel := context.WithTimeout(ctx, timeout)
		body := io.MultiReader(bytes.NewReader(header), bytes.NewReader(data), bytes.NewReader(footer))
		r, err := u.request(partCtx, s, "POST", target.host, route, q, writer.FormDataContentType(), body, length)
		cancel()
		u.observe(target, start, len(data), err)
		if (err != errNetwork && err != remoteError(31233)) || ctx.Err() != nil || attempt == 1 {
			return r, err
		}
		avoid = target.host
	}
	return reply{}, errNetwork
}

func (u *uploader) file(ctx context.Context, s session, local, remote string) error {
	file, err := os.Open(local)
	if err != nil {
		return errChanged
	}
	defer file.Close()
	st, err := file.Stat()
	if err != nil || !st.Mode().IsRegular() {
		return errChanged
	}
	if st.Size() > maxPiece {
		return u.multipart(ctx, s, file, st, remote)
	}
	u.prepare(ctx, s)
	u.slots <- struct{}{}
	defer func() { <-u.slots }()
	data := make([]byte, st.Size())
	if _, err = io.ReadFull(file, data); err != nil {
		return errChanged
	}
	q := query(s, "upload")
	q.Set("path", remote)
	q.Set("ondup", "overwrite")
	r, err := u.part(ctx, s, pcsFile, q, data)
	if err != nil {
		return err
	}
	return checkReceipt(r.receipt, remote, st.Size(), checksum(data))
}

func (u *uploader) form(ctx context.Context, s session, action string, form url.Values) (reply, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	body := form.Encode()
	return u.request(ctx, s, "POST", panHost, "/api/"+action, nil, "application/x-www-form-urlencoded", strings.NewReader(body), int64(len(body)))
}

func (u *uploader) multipart(ctx context.Context, s session, file *os.File, st os.FileInfo, remote string) error {
	n := (st.Size() + maxPiece - 1) / maxPiece
	if n > 10000 {
		return errLegacy
	}
	// Establish the upload route while hashing and negotiating the file.
	ready := make(chan struct{})
	go func() { defer close(ready); u.prepare(ctx, s) }()
	nParts := int(n)
	blocks := make([]string, nParts)
	total := md5.New()
	// Hash the actual blocks before asking Baidu to open a multipart upload.
	for i := range blocks {
		h := md5.New()
		if _, err := io.Copy(io.MultiWriter(total, h), io.NewSectionReader(file, int64(i)*maxPiece, maxPiece)); err != nil {
			return errChanged
		}
		blocks[i] = hex.EncodeToString(h.Sum(nil))
	}
	digest := hex.EncodeToString(total.Sum(nil))
	list, _ := json.Marshal(blocks)
	fields := url.Values{"path": {remote}, "size": {fmt.Sprint(st.Size())}, "isdir": {"0"}, "rtype": {"3"}, "block_list": {string(list)}, "autoinit": {"1"}}
	pre, err := u.form(ctx, s, "precreate", fields)
	if err != nil {
		return err
	}
	if pre.ReturnType == 2 {
		return checkReceipt(pre.Info, remote, st.Size(), digest)
	}
	if pre.UploadID == "" {
		return errIntegrity
	}
	<-ready
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	jobs := make(chan int, nParts)
	for i := range blocks {
		jobs <- i
	}
	close(jobs)
	var wg sync.WaitGroup
	var first error
	var once sync.Once
	send := func(i int) error {
		select {
		case u.slots <- struct{}{}:
		case <-ctx.Done():
			return ctx.Err()
		}
		defer func() { <-u.slots }()
		offset := int64(i) * maxPiece
		data := make([]byte, min(int64(maxPiece), st.Size()-offset))
		if _, err := file.ReadAt(data, offset); err != nil || checksum(data) != blocks[i] {
			return errChanged
		}
		q := query(s, "upload")
		q.Set("type", "tmpfile")
		q.Set("path", remote)
		q.Set("partseq", strconv.Itoa(i))
		q.Set("partoffset", fmt.Sprint(offset))
		q.Set("uploadid", pre.UploadID)
		r, err := u.part(ctx, s, "/rest/2.0/pcs/superfile2", q, data)
		if err != nil {
			return err
		}
		if !strings.EqualFold(r.MD5, blocks[i]) {
			return errIntegrity
		}
		return nil
	}
	for range min(cap(u.slots), nParts) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() != nil {
					return
				}
				if err := send(i); err != nil {
					once.Do(func() { first = err; stop() })
					return
				}
			}
		}()
	}
	wg.Wait()
	if first != nil {
		return first
	}
	now, err := file.Stat()
	if err != nil || now.Size() != st.Size() || !now.ModTime().Equal(st.ModTime()) {
		return errChanged
	}
	fields.Del("autoinit")
	fields.Set("uploadid", pre.UploadID)
	fields.Set("target_path", path.Dir(remote))
	result, err := u.form(ctx, s, "create", fields)
	if err != nil {
		return err
	}
	return checkReceipt(result.receipt, remote, st.Size(), digest)
}
