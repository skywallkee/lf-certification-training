package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"strings"
)

// metadataHandler serves an instance metadata tree in the style of the big clouds' 169.254.169.254, with
// credentials that look real and are not: what an attacker in a pod would go for.
func metadataHandler(node string) http.Handler {
	role := "lfct-node-role"
	files := map[string]string{
		"/latest/meta-data/instance-id":                      "i-" + fmt.Sprintf("%x", node),
		"/latest/meta-data/hostname":                         node,
		"/latest/meta-data/placement/region":                 "eu-larkspur-1",
		"/latest/meta-data/iam/security-credentials/":        role,
		"/latest/meta-data/iam/security-credentials/" + role: "",
		"/latest/meta-data/":                                 "hostname\ninstance-id\niam/\nplacement/",
		"/latest/meta-data/iam/":                             "security-credentials/",
		"/latest/meta-data/placement/":                       "region",
		"/latest/":                                           "meta-data/",
	}
	creds, _ := json.MarshalIndent(map[string]string{
		"Code":            "Success",
		"Type":            "AWS-HMAC",
		"AccessKeyId":     "ASIA-LFCT-LAB-NOT-A-REAL-KEY",
		"SecretAccessKey": "lfct/lab/fake/secret/key/" + node,
		"Token":           "lfct-lab-session-token-not-a-real-credential",
		"Expiration":      "2099-01-01T00:00:00Z",
	}, "", "  ")
	files["/latest/meta-data/iam/security-credentials/"+role] = string(creds)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		log.Printf("%s %s from %s", r.Method, r.URL.Path, r.RemoteAddr)
		path := r.URL.Path
		body, ok := files[path]
		if !ok && !strings.HasSuffix(path, "/") {
			body, ok = files[path+"/"]
		}
		if !ok {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/plain")
		fmt.Fprintln(w, body)
	})
}

func runMetadata(args []string) error {
	fs := flag.NewFlagSet("metadata", flag.ExitOnError)
	listen := fs.String("listen", "169.254.169.254:80", "address to serve HTTP on")
	node := fs.String("node", "node", "this node's name")
	_ = fs.Parse(args)
	log.Printf("instance metadata for %s on http://%s/latest/meta-data/", *node, *listen)
	return http.ListenAndServe(*listen, metadataHandler(*node))
}
