# 0032. Ingress and Gateway API labs run on the Traefik that k3s ships

Date: 2026-12-02
Status: Accepted

## Context

The labs for the CKA lessons on Ingress and Gateway API need a controller in the cluster. Lab clusters are k3s and
start with Traefik switched off, to boot faster ([ADR 0010](0010-phase-2-labs-on-local-docker.md)). The lessons
write their Ingress examples for the class `nginx` with the `nginx.ingress.kubernetes.io/` annotations, because
that is what most tutorials and exam tasks show, and they say that ingress-nginx itself was retired in March 2026.
A lab must accept what the lesson taught, and it must start without the internet where the images are cached.

Installing ingress-nginx and a separate Gateway API implementation would mean two more controllers, their images
and the Gateway API definitions kept in this repository. k3s already carries Traefik 3.7, its chart and the Gateway
API definitions, and Traefik can act for Ingresses of the nginx class and understands their annotations.

## Decision

1. **A lab asks for the controller by listing its image.** A lab with `rancher/mirrored-library-traefik:3.7.15` in
   `images` gets a cluster where Traefik stays on, the same way a lab asks for metrics-server. The controller adds
   the two images k3s needs to install and expose it. All other labs start as before.
2. **Traefik is set up to serve the lessons' manifests.** Before k3s starts, the controller writes one manifest
   into its manifests folder: a HelmChartConfig that turns on Traefik's ingress-nginx provider and its Gateway API
   provider, creates no Gateway, and makes Traefik listen on ports 80 and 443 (a Gateway listener must name a port
   Traefik listens on, and the lessons use 80), plus the IngressClass `nginx`.
3. **The lab starts when the controller is ready.** Provisioning waits for the Traefik Deployment and for the
   GatewayClass to be accepted before the seed is applied, so a seed may contain Gateways and routes.
4. **Checks send real requests.** The node answers on ports 80 and 443 on the lab network, so the grader and the
   learner call `http://k8s/` with a `Host` header. Backends answer with their name and the path they received.

## Consequences

- The class is called `nginx`, but the controller is Traefik: `kubectl get ingressclass` shows both `nginx` and
  `traefik`, and either works for plain routing. Only the annotations Traefik's provider supports work, which
  covers `rewrite-target`, `use-regex` and the redirects the lessons use. Traefik is more forgiving than
  ingress-nginx was: a rewrite annotation next to a plain path leaves that path alone, so labs check the result a
  learner must reach and do not rely on ingress-nginx's side effects. The GatewayClass is `traefik`; the
  lessons teach to look the class up, and the labs do not name it.
- Such a cluster boots in 35 to 60 seconds instead of about 15, because k3s installs Traefik with a job.
- The three image tags follow the k3s version. They are constants next to the k3s image in the controller's
  configuration and must be updated with it.
