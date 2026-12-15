package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"sync"
	"time"
)

// Large Netdisk downloads may require the signed-in client. Only the private
// helper handles the account. Callers supply a storage path, never a URL.
const readChunk = 1 << 20

var edgeName = regexp.MustCompile("^[a-z0-9-]+[.]baidupcs[.]com$")

type readKey struct {
	user   uint64
	remote string
}
type signedEdges struct {
	expires time.Time
	urls    []string
}
type linkCache struct {
	sync.Mutex
	items map[readKey]signedEdges
}

func (e *engine) readRange(ctx context.Context, s session, remote string, offset, length int64) ([]byte, int64, error) {
	if !validRemote(remote) || offset < 0 || offset > 1<<43 || length <= 0 || length > readChunk {
		return nil, 0, errInvalid
	}
	key := readKey{s.UID, remote}
	e.reads.Lock()
	cached := e.reads.items[key]
	e.reads.Unlock()
	if time.Now().After(cached.expires) {
		urls, err := e.links(s, remote)
		if err != nil {
			return nil, 0, err
		}
		cached = signedEdges{time.Now().Add(3 * time.Minute), urls}
		e.reads.Lock()
		if e.reads.items == nil || len(e.reads.items) >= 128 {
			e.reads.items = make(map[readKey]signedEdges)
		}
		e.reads.items[key] = cached
		e.reads.Unlock()
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var last error = errNetwork
	for i, raw := range cached.urls {
		if i >= 3 || ctx.Err() != nil {
			break
		}
		data, total, err := e.readEdge(ctx, s, raw, offset, length)
		if err == nil {
			return data, total, nil
		}
		last = err
	}
	e.reads.Lock()
	delete(e.reads.items, key)
	e.reads.Unlock()
	return nil, 0, last
}

func (e *engine) readEdge(ctx context.Context, s session, raw string, start, length int64) ([]byte, int64, error) {
	endpoint, err := url.Parse(raw)
	if err != nil || endpoint.Scheme != "https" || endpoint.User != nil || endpoint.Fragment != "" || !edgeName.MatchString(endpoint.Host) {
		return nil, 0, errInvalid
	}
	req, err := http.NewRequestWithContext(ctx, "GET", raw, nil)
	if err != nil {
		return nil, 0, errInvalid
	}
	req.AddCookie(&http.Cookie{Name: "BDUSS", Value: s.BDUSS})
	if s.panAgent != "" {
		req.Header.Set("User-Agent", s.panAgent)
	}
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, start+length-1))
	client := http.Client{Transport: e.transport, CheckRedirect: stopRedirect, Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, errNetwork
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPartialContent {
		return nil, 0, remoteError(resp.StatusCode)
	}
	var from, to, total int64
	label := resp.Header.Get("Content-Range")
	if _, err = fmt.Sscanf(label, "bytes %d-%d/%d", &from, &to, &total); err != nil || from != start || to != start+length-1 || total <= to || (resp.ContentLength >= 0 && resp.ContentLength != length) {
		return nil, 0, errIntegrity
	}
	if label != fmt.Sprintf("bytes %d-%d/", from, to)+strconv.FormatInt(total, 10) {
		return nil, 0, errIntegrity
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, length+1))
	if err != nil || int64(len(data)) != length {
		return nil, 0, errIntegrity
	}
	return data, total, nil
}
