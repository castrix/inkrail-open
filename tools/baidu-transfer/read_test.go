package main

import (
	"context"
	"net/http"
	"testing"
)

func TestRangeRequiresAProviderEdge(t *testing.T) {
	calls := 0
	e := engine{transport: roundTrip(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Header.Get("Range") != "bytes=2-4" {
			t.Fatal("incorrect range")
		}
		r := response("abc")
		r.StatusCode = 206
		r.ContentLength = 3
		r.Header.Set("Content-Range", "bytes 2-4/12")
		if calls > 1 {
			r.Header.Set("Content-Range", "bytes 3-5/12")
		}
		return r, nil
	})}
	const link = "https://d1.baidupcs.com/file"
	for _, bad := range []string{"http://d1.baidupcs.com/file", "https://other.invalid/file", "https://fake.baidupcs.com.invalid/file", "https://user@d1.baidupcs.com/file", "https://d1.baidupcs.com:444/file"} {
		if _, _, err := e.readEdge(context.Background(), sample, bad, 2, 3); err != errInvalid {
			t.Fatal("unsafe link accepted")
		}
	}
	if calls != 0 {
		t.Fatal("unexpected request")
	}
	data, total, err := e.readEdge(context.Background(), sample, link, 2, 3)
	if string(data) != "abc" || total != 12 || err != nil {
		t.Fatal("incorrect range receipt")
	}
	if _, _, err := e.readEdge(context.Background(), sample, link, 2, 3); err != errIntegrity {
		t.Fatal("wrong offset accepted")
	}
	if _, _, err := e.readRange(context.Background(), sample, target, 0, readChunk+1); err != errInvalid {
		t.Fatal("excessive request accepted")
	}
}
