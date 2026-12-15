package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (fn roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func response(text string) *http.Response {
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(text)), Header: make(http.Header)}
}
func fixture(t *testing.T, size int) (string, []byte) {
	t.Helper()
	data := bytes.Repeat([]byte("r"), size)
	if size > maxPiece {
		data[maxPiece] = 'x'
	}
	name := filepath.Join(t.TempDir(), "probe.bin")
	if err := os.WriteFile(name, data, 0600); err != nil {
		t.Fatal(err)
	}
	return name, data
}

const target = "/inkrail-open/speedtest/probe.bin"

var sample = session{UID: 123, BDUSS: "fixture-cookie", Stoken: "fixture-stoken", appID: 1}

func readPart(r *http.Request) ([]byte, error) {
	_, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	if int64(len(data)) != r.ContentLength {
		return nil, errors.New("incorrect Content-Length")
	}
	reader := multipart.NewReader(bytes.NewReader(data), params["boundary"])
	file, err := reader.NextPart()
	if err != nil {
		return nil, err
	}
	if file.FormName() != "file" {
		return nil, errors.New("wrong form field")
	}
	return io.ReadAll(file)
}

func TestProfileAndPathBoundaries(t *testing.T) {
	profile := filepath.Join(t.TempDir(), "profile.json")
	if err := os.WriteFile(profile, []byte(`{"baidu_active_uid":123,"baidu_user_list":[{"uid":123,"bduss":"fixture-cookie"}],"appid":1}`), 0600); err != nil {
		t.Fatal(err)
	}
	e := engine{profile: profile}
	r, err := e.execute(context.Background(), command{Op: "account", ID: 1})
	if err != nil || r.Account != "123" {
		t.Fatal("account")
	}
	for _, c := range []command{
		{Op: "upload", Account: "222", Remote: target},
		{Op: "links", Account: "123", Remote: "/inkrail-open/../other"},
		{Op: "links", Account: "123", Remote: "/inkrail-open-other/name"},
		{Op: "upload", Account: "123", Remote: target, Local: "relative/probe.bin"},
		{Op: "upload", Account: "123", Remote: target, Local: profile},
	} {
		if _, err := e.execute(context.Background(), c); err != errInvalid && err != errAccount {
			t.Fatalf("unsafe command %+v", c)
		}
	}
	if err := os.WriteFile(profile, []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := e.execute(context.Background(), command{Op: "links", Account: "123", Remote: target}); err != errLogin {
		t.Fatal("stale credentials")
	}
	if strings.Contains(safeFailure(errors.New("fixture-cookie")), "fixture") {
		t.Fatal("unsafe error")
	}
}

func TestAuthenticatedLocateUsesTrustedOrigin(t *testing.T) {
	count := 0
	e := engine{transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		count++
		if r.URL.Host != controlHost || r.URL.Scheme != "https" || r.URL.Query().Get("path") != target || !strings.Contains(r.Header.Get("cookie"), sample.BDUSS) {
			t.Error("bad request origin, cookie or path")
		}
		return response(`{"urls":[{"url":"https://nd1.baidupcs.com/a","encrypt":0},{"url":"ignored","encrypt":1}]}`), nil
	})}
	links, err := e.links(sample, target)
	if count != 1 || err != nil || len(links) != 1 || links[0] != "https://nd1.baidupcs.com/a" {
		t.Fatalf("locate failed: %v", err)
	}
}

const mirrors = `{"servers":[{"server":"https://fake.pcs.baidu.com.evil.invalid"},{"server":"https://abc.pcs.baidu.com@untrusted.invalid"},{"server":"https://c1.pcs.baidu.com"},{"server":"https://c2.pcs.baidu.com"}]}`

func TestSingleFileRetryAndIntegrity(t *testing.T) {
	local, data := fixture(t, 901)
	var calls []string
	u := newUploader(roundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Query().Get("method") == "locateupload" {
			return response(mirrors), nil
		}
		calls = append(calls, r.URL.Host)
		if r.URL.Scheme != "https" || r.URL.Query().Get("path") != target || r.URL.Query().Get("ondup") != "overwrite" {
			t.Error("invalid request")
		}
		if r.URL.Host == "c1.pcs.baidu.com" {
			return response(`{"error_code":31233}`), nil
		}
		b, err := readPart(r)
		if err != nil || !bytes.Equal(data, b) {
			t.Error("incorrect bytes")
		}
		return response(fmt.Sprintf(`{"fs_id":44,"size":901,"path":%q,"md5":%q}`, target, checksum(data))), nil
	}))
	if err := u.file(context.Background(), sample, local, target); err != nil {
		t.Fatal(err)
	}
	if strings.Join(calls, ",") != "c1.pcs.baidu.com,c2.pcs.baidu.com" {
		t.Fatal("unsafe or missing retry", calls)
	}
	if checkReceipt(receipt{ID: "44", Path: target, Size: 901, MD5: checksum([]byte("wrong"))}, target, 901, checksum(data)) != errIntegrity {
		t.Error("accepted checksum mismatch")
	}
	if checkReceipt(receipt{ID: "44", Path: "else", Size: 901}, target, 901, "") != errIntegrity {
		t.Error("accepted wrong path")
	}
}
func TestMultipartOrderingAndFailures(t *testing.T) {
	local, data := fixture(t, maxPiece+35)
	for _, corrupt := range []bool{false, true} {
		var mu sync.Mutex
		var pieces []string
		var commits atomic.Int32
		u := newUploader(roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.URL.Query().Get("method") == "locateupload" {
				return response(mirrors), nil
			}
			switch r.URL.Path {
			case "/api/precreate":
				return response(`{"errno":0,"return_type":1,"uploadid":"probe"}`), nil
			case "/rest/2.0/pcs/superfile2":
				q := r.URL.Query()
				b, err := readPart(r)
				if err != nil {
					t.Error(err)
				}
				mu.Lock()
				pieces = append(pieces, q.Get("partseq")+":"+q.Get("partoffset"))
				mu.Unlock()
				if corrupt && q.Get("partseq") == "1" {
					return response(`{"md5":"wrong"}`), nil
				}
				return response(fmt.Sprintf(`{"md5":%q}`, checksum(b))), nil
			case "/api/create":
				commits.Add(1)
				raw, _ := io.ReadAll(r.Body)
				form, _ := url.ParseQuery(string(raw))
				expected, _ := json.Marshal([]string{checksum(data[:maxPiece]), checksum(data[maxPiece:])})
				if form.Get("block_list") != string(expected) || form.Get("path") != target || form.Get("uploadid") != "probe" {
					t.Error("wrong commit")
				}
				return response(fmt.Sprintf(`{"errno":0,"fs_id":99,"size":%d,"path":%q}`, len(data), target)), nil
			}
			return nil, errInvalid
		}))
		err := u.file(context.Background(), sample, local, target)
		if corrupt {
			if err != errIntegrity || commits.Load() != 0 {
				t.Fatal("published an invalid upload")
			}
		} else {
			sort.Strings(pieces)
			if err != nil || commits.Load() != 1 || strings.Join(pieces, ",") != fmt.Sprintf("0:0,1:%d", maxPiece) {
				t.Fatalf("multipart %v %v", pieces, err)
			}
		}
	}
}

func TestNoCredentialRedirectOrRateLimitRetry(t *testing.T) {
	local, _ := fixture(t, 16)
	for _, code := range []int{302, 429} {
		attempts := 0
		u := newUploader(roundTrip(func(r *http.Request) (*http.Response, error) {
			if r.URL.Query().Get("method") == "locateupload" {
				return response(mirrors), nil
			}
			attempts++
			res := response("{}")
			res.StatusCode = code
			res.Header.Set("Location", "https://other.example.net/")
			return res, nil
		}))
		if u.file(context.Background(), sample, local, target) != remoteError(code) || attempts != 1 {
			t.Error("unexpected retry or redirect", code)
		}
	}
}
