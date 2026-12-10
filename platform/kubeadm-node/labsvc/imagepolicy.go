package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
)

// rule is one line of the rules file: "deny <regexp>" or "allow <regexp>", matched against each image.
type rule struct {
	allow bool
	re    *regexp.Regexp
	text  string
}

// loadRules reads the rules file. Blank lines and lines starting with # are skipped.
func loadRules(path string) ([]rule, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var rules []rule
	sc := bufio.NewScanner(f)
	for n := 1; sc.Scan(); n++ {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		verb, expr, ok := strings.Cut(line, " ")
		if !ok || (verb != "allow" && verb != "deny") {
			return nil, fmt.Errorf("%s:%d: want \"allow <regexp>\" or \"deny <regexp>\"", path, n)
		}
		re, err := regexp.Compile(strings.TrimSpace(expr))
		if err != nil {
			return nil, fmt.Errorf("%s:%d: %v", path, n, err)
		}
		rules = append(rules, rule{allow: verb == "allow", re: re, text: line})
	}
	return rules, sc.Err()
}

// decide applies the first rule that matches each image; an image no rule matches is allowed.
func decide(rules []rule, images []string) (bool, string) {
	for _, image := range images {
		for _, r := range rules {
			if r.re.MatchString(image) {
				if !r.allow {
					return false, fmt.Sprintf("image %s is denied by the rule %q", image, r.text)
				}
				break
			}
		}
	}
	return true, ""
}

// The parts of an ImageReview (imagepolicy.k8s.io/v1alpha1) the backend reads and writes.
type imageReview struct {
	APIVersion string `json:"apiVersion"`
	Kind       string `json:"kind"`
	Spec       struct {
		Containers []struct {
			Image string `json:"image"`
		} `json:"containers"`
		Namespace string `json:"namespace,omitempty"`
	} `json:"spec"`
	Status struct {
		Allowed bool   `json:"allowed"`
		Reason  string `json:"reason,omitempty"`
	} `json:"status"`
}

func imagePolicyHandler(rulesPath string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var review imageReview
		if err := json.NewDecoder(r.Body).Decode(&review); err != nil {
			http.Error(w, "not an ImageReview: "+err.Error(), http.StatusBadRequest)
			return
		}
		// Read on every request, so that a lab can change the rules without a restart.
		rules, err := loadRules(rulesPath)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		images := make([]string, 0, len(review.Spec.Containers))
		for _, c := range review.Spec.Containers {
			images = append(images, c.Image)
		}
		review.Status.Allowed, review.Status.Reason = decide(rules, images)
		if review.APIVersion == "" {
			review.APIVersion = "imagepolicy.k8s.io/v1alpha1"
		}
		review.Kind = "ImageReview"
		log.Printf("namespace=%s images=%v allowed=%t %s", review.Spec.Namespace, images, review.Status.Allowed, review.Status.Reason)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(review)
	}
}

// defaultRules is the rules file the backend writes when there is none: it allows every image.
const defaultRules = "# One rule per line: \"deny <regexp>\" or \"allow <regexp>\", matched against each image of a pod.\n" +
	"# The first rule that matches an image decides; an image that no rule matches is allowed.\n"

func runImagePolicy(args []string) error {
	fs := flag.NewFlagSet("image-policy", flag.ExitOnError)
	listen := fs.String("listen", ":8443", "address to serve HTTPS on")
	cert := fs.String("cert", "/etc/kubernetes/image-policy/webhook.crt", "TLS certificate")
	key := fs.String("key", "/etc/kubernetes/image-policy/webhook.key", "TLS key")
	rules := fs.String("rules", "/etc/kubernetes/image-policy/rules", "rules file")
	_ = fs.Parse(args)
	if _, err := os.Stat(*rules); os.IsNotExist(err) {
		if err := os.WriteFile(*rules, []byte(defaultRules), 0o644); err != nil {
			return err
		}
	}
	if _, err := loadRules(*rules); err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/image_policy", imagePolicyHandler(*rules))
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { fmt.Fprintln(w, "ok") })
	log.Printf("image policy webhook on https://%s/image_policy, rules in %s", *listen, *rules)
	return http.ListenAndServeTLS(*listen, *cert, *key, mux)
}
