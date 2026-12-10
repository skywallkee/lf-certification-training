// lfct-labsvc: small services that CKS labs need on a kubeadm node, standard library only.
//
//	lfct-labsvc image-policy --listen :8443 --cert C --key K --rules R
//	    An ImagePolicyWebhook backend: answers the API server's ImageReview requests from a rules file.
//	lfct-labsvc metadata --listen 169.254.169.254:80 --node NAME
//	    A cloud-style instance metadata service, with fake credentials, for labs that protect it.
//	lfct-labsvc gencert --dir D --hosts h1,h2
//	    A self-signed certificate (D/webhook.crt, D/webhook.key) for the webhook, unless one is there.
package main

import (
	"fmt"
	"os"
)

func main() {
	if len(os.Args) < 2 {
		usage()
	}
	var err error
	switch os.Args[1] {
	case "image-policy":
		err = runImagePolicy(os.Args[2:])
	case "metadata":
		err = runMetadata(os.Args[2:])
	case "gencert":
		err = runGencert(os.Args[2:])
	default:
		usage()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "lfct-labsvc:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: lfct-labsvc image-policy|metadata|gencert [flags]")
	os.Exit(2)
}
