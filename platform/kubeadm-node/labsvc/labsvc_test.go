package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeRules(t *testing.T, text string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "rules")
	if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestDecideFirstMatchWinsAndDefaultAllow(t *testing.T) {
	rules, err := loadRules(writeRules(t, "# comment\n\nallow ^registry\\.larkspur\\.lab/\ndeny :latest$\ndeny ^docker\\.io/\n"))
	if err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		images []string
		want   bool
	}{
		{[]string{"registry.larkspur.lab/app:latest"}, true},
		{[]string{"nginx:latest"}, false},
		{[]string{"docker.io/library/nginx:1.29"}, false},
		{[]string{"ghcr.io/x/y:1.0"}, true},
		{[]string{"ghcr.io/x/y:1.0", "busybox:latest"}, false},
		{nil, true},
	}
	for _, c := range cases {
		if got, reason := decide(rules, c.images); got != c.want {
			t.Errorf("decide(%v) = %v (%s), want %v", c.images, got, reason, c.want)
		}
	}
}

func TestLoadRulesRejectsBadLines(t *testing.T) {
	for _, text := range []string{"block nginx", "deny", "deny ([", "allow"} {
		if _, err := loadRules(writeRules(t, text)); err == nil {
			t.Errorf("loadRules(%q) accepted a bad line", text)
		}
	}
}

func review(t *testing.T, h http.Handler, images ...string) imageReview {
	t.Helper()
	var req imageReview
	req.APIVersion = "imagepolicy.k8s.io/v1alpha1"
	req.Kind = "ImageReview"
	req.Spec.Namespace = "payments"
	for _, i := range images {
		req.Spec.Containers = append(req.Spec.Containers, struct {
			Image string `json:"image"`
		}{i})
	}
	body, _ := json.Marshal(req)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/image_policy", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var out imageReview
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestImagePolicyHandlerRereadsRules(t *testing.T) {
	path := writeRules(t, "deny :latest$\n")
	h := imagePolicyHandler(path)
	if out := review(t, h, "nginx:latest"); out.Status.Allowed || !strings.Contains(out.Status.Reason, "nginx:latest") {
		t.Fatalf("latest allowed: %+v", out.Status)
	}
	if out := review(t, h, "nginx:1.29"); !out.Status.Allowed || out.Kind != "ImageReview" {
		t.Fatalf("pinned image denied: %+v", out)
	}
	if err := os.WriteFile(path, []byte("deny ^nginx\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if out := review(t, h, "nginx:1.29"); out.Status.Allowed {
		t.Fatal("rules change not picked up")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/image_policy", strings.NewReader("{")))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad body: status %d", rec.Code)
	}
}

func TestMetadata(t *testing.T) {
	srv := httptest.NewServer(metadataHandler("controlplane"))
	defer srv.Close()
	get := func(path string) (int, string) {
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var b bytes.Buffer
		_, _ = b.ReadFrom(resp.Body)
		return resp.StatusCode, b.String()
	}
	if code, body := get("/latest/meta-data/iam/security-credentials/"); code != 200 || strings.TrimSpace(body) != "lfct-node-role" {
		t.Fatalf("role list: %d %q", code, body)
	}
	if code, body := get("/latest/meta-data/iam/security-credentials/lfct-node-role"); code != 200 || !strings.Contains(body, "AccessKeyId") {
		t.Fatalf("creds: %d %q", code, body)
	}
	if code, body := get("/latest/meta-data/hostname"); code != 200 || strings.TrimSpace(body) != "controlplane" {
		t.Fatalf("hostname: %d %q", code, body)
	}
	if code, _ := get("/latest/meta-data/iam"); code != 200 {
		t.Fatalf("dir without slash: %d", code)
	}
	if code, _ := get("/nope"); code != 404 {
		t.Fatalf("unknown path: %d", code)
	}
}

func TestGencertWritesOnce(t *testing.T) {
	dir := t.TempDir()
	if err := runGencert([]string{"--dir", dir, "--hosts", "localhost,127.0.0.1,controlplane"}); err != nil {
		t.Fatal(err)
	}
	first, err := os.ReadFile(filepath.Join(dir, "webhook.crt"))
	if err != nil {
		t.Fatal(err)
	}
	if err := runGencert([]string{"--dir", dir}); err != nil {
		t.Fatal(err)
	}
	second, _ := os.ReadFile(filepath.Join(dir, "webhook.crt"))
	if !bytes.Equal(first, second) {
		t.Fatal("existing certificate was replaced")
	}
}
