# syntax=docker/dockerfile:1.7
# Lab workstation image: the learner's terminal (ttyd + tmux as the unprivileged "candidate" user) and the
# grader sidecar (kubectl + Chainsaw). One image, two roles; the lab controller picks the command.
# The runtime stays Ubuntu on purpose: the real exams give candidates an Ubuntu shell, so the lab should feel the same.
#
# Behind a TLS-inspecting proxy, pass its CA as a build secret:
#   docker build --secret id=extra_ca,src=/path/to/ca.crt ...
# apt and curl retry with backoff when a mirror or download host hiccups (see apt-install.sh). If Ubuntu's
# main mirror stays broken, pick another: --build-arg APT_MIRROR=http://de.archive.ubuntu.com/ubuntu

ARG UBUNTU_VERSION=24.04

# --- Downloads: fetch and checksum-verify the static binaries in a throwaway stage -------------------------------
FROM ubuntu:${UBUNTU_VERSION} AS downloads
ARG TARGETARCH=amd64
ARG KUBECTL_VERSION=v1.37.3
ARG CHAINSAW_VERSION=v0.2.15
ARG TTYD_VERSION=1.7.7
ARG HELM_VERSION=v4.3.2
# Third-party files the Helm and operator labs install offline (see "Charts and operators" below).
ARG METRICS_SERVER_CHART_VERSION=3.14.0
ARG METRICS_SERVER_CHART_SHA256=c2ca1185c01e6e7f53dd1b7d131f0c9b3fa50e003ed068b784563a1b5a3422a1
# cert-manager for the operator lab that installs one from its chart. 1.21 (the newest release) lists Kubernetes 1.33 to 1.36 as tested; it runs on the 1.37 labs too. Its
# images are on quay.io. The checksum is the digest in charts.jetstack.io/index.yaml.
ARG CERT_MANAGER_CHART_VERSION=v1.21.3
ARG CERT_MANAGER_CHART_SHA256=9ec67938b2981d8b333af61b3fcf53e26b4f6f5deb7ccda3de4ea116bb373a17
# 2.19.2 is the last RabbitMQ Cluster Operator release with its image on Docker Hub (later ones are on ghcr.io only),
# so it works with the Docker Hub mirror fallback (LAB_IMAGE_MIRROR) like every other lab image.
ARG RABBITMQ_OPERATOR_VERSION=2.19.2
ARG RABBITMQ_OPERATOR_SHA256=e2f1a41fb8c5be2c64fa891c50d5db16e25dd077ccb8cd48064c4e23e8ea7c8f
# The VerticalPodAutoscaler CRDs, for the VPA mock exam tasks (the API only: no recommender runs in a lab).
ARG VPA_VERSION=1.8.1
ARG VPA_CRD_SHA256=2916e9b8e0699375ed8eca8af81e00c5a8cf9d68a70b4796e24d43794838d623
ARG KUBECTX_VERSION=v0.9.5
# The CKS tools on the workstation: image scanning and SBOMs (Trivy, syft), signing (cosign), static analysis of
# manifests (Kubesec, KubeLinter). KubeLinter publishes no checksum file, so its archive hashes are pinned here.
ARG TRIVY_VERSION=0.77.0
ARG SYFT_VERSION=1.57.2
ARG COSIGN_VERSION=v3.1.6
ARG KUBESEC_VERSION=v2.15.0
ARG KUBE_LINTER_VERSION=v0.8.3
ARG KUBE_LINTER_SHA256_AMD64=1a6d8419b11971372971fdbc22682b684ebfb7cf1c39591662d1b6ca736c41df
ARG KUBE_LINTER_SHA256_ARM64=802e1b09eabd08f6f0a060a6b8ab2bf7bc7e6bf4f673bb2692303704c84b3e22
# Kubesec validates each manifest against the Kubernetes JSON schemas, which it would fetch from GitHub: the workload
# kinds are baked in from this commit of yannh/kubernetes-json-schema (the hash covers the files in KUBESEC_KINDS order).
ARG KUBESEC_SCHEMA_COMMIT=e62c03bd5a52fd34ff6ac28d083e2a300e0ae7c1
ARG KUBESEC_KINDS="pod-v1 deployment-apps-v1 statefulset-apps-v1 daemonset-apps-v1 replicaset-apps-v1 job-batch-v1 cronjob-batch-v1 replicationcontroller-v1"
ARG KUBESEC_SCHEMAS_SHA256=d3b58bdb3e8bde098980a872718032e165b8f85b00fef254ae176a97dff99387
# SBOMs the Kubernetes way (bom, on the CKS exam's allowed docs) and the Cilium CLI (cilium status, encryption status).
ARG BOM_VERSION=v0.8.0
ARG CILIUM_CLI_VERSION=v0.20.3
# Istio for the CKS labs on service meshes and mTLS (ADR 0044): istioctl, plus the release's samples and manifests
# in /opt/istio. Its images (docker.io/istio/pilot and proxyv2) are listed by the labs that install it.
ARG ISTIO_VERSION=1.32.1
# Policy engines a CKS lab installs from these release manifests (images: the lab lists them; Kyverno's point at ghcr.io,
# where it publishes the same images as at reg.kyverno.io, so the image cache and mirrors handle them like any other).
ARG KYVERNO_VERSION=v1.20.0
ARG KYVERNO_SHA256=a93cbe980ce77142f6a5b2c0fdee72a2aaa7b1d0434116d2adbed1909dc9483e
ARG GATEKEEPER_VERSION=v3.24.0
ARG GATEKEEPER_SHA256=1ac4138e0a115f0b72685dd0cc7ff9eed2612bb0880fb5e435a3b73019c1de8b
# The NGINX Ingress controller, whose docs the CKS exam allows, for the labs on Ingress TLS and its annotations (ADR 0045):
# the bare-metal release manifest (a NodePort Service, fixed at 30880 for HTTP and 30443 for HTTPS), images by tag.
# The project retired the controller in March 2026; v1.15.1 is its last release. A lab lists its two images.
ARG INGRESS_NGINX_VERSION=v1.15.1
ARG INGRESS_NGINX_SHA256=16b9b62df45b8ed8f1ecaed0341d583b3360e4b63c41fe00413f6a1fa2f95bec
# crane, for the labs with a container registry (ADR 0045): copy, push, list and inspect images in it.
ARG CRANE_VERSION=v0.22.1
ARG INSTALL_HELM=true
ARG APT_MIRROR=
RUN --mount=type=bind,source=apt-install.sh,target=/tmp/apt-install.sh \
    sh /tmp/apt-install.sh ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /out
RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
CA=""; [ -s /run/secrets/extra_ca ] && CA="--cacert /run/secrets/extra_ca"
get() { curl -fsSL --connect-timeout 20 --retry 5 --retry-delay 3 --retry-all-errors $CA "$@"; }
case "$TARGETARCH" in amd64) TTYD_ARCH=x86_64 ;; arm64) TTYD_ARCH=aarch64 ;; *) echo "unsupported arch $TARGETARCH"; exit 1 ;; esac
cd /tmp

get -o kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${TARGETARCH}/kubectl"
echo "$(get "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${TARGETARCH}/kubectl.sha256")  kubectl" | sha256sum -c -

get -o "ttyd.${TTYD_ARCH}" "https://github.com/tsl0922/ttyd/releases/download/${TTYD_VERSION}/ttyd.${TTYD_ARCH}"
get "https://github.com/tsl0922/ttyd/releases/download/${TTYD_VERSION}/SHA256SUMS" | grep " ttyd.${TTYD_ARCH}\$" | sha256sum -c -
mv "ttyd.${TTYD_ARCH}" ttyd

CS="chainsaw_linux_${TARGETARCH}.tar.gz"
get -o "$CS" "https://github.com/kyverno/chainsaw/releases/download/${CHAINSAW_VERSION}/${CS}"
get "https://github.com/kyverno/chainsaw/releases/download/${CHAINSAW_VERSION}/checksums.txt" | grep " ${CS}\$" | sha256sum -c -
tar -xzf "$CS" chainsaw

# kubectx and kubens: not in the real exams, but the course teaches them (and the kubectl config commands they wrap).
case "$TARGETARCH" in amd64) KCTX_ARCH=x86_64 ;; *) KCTX_ARCH=$TARGETARCH ;; esac
get -o kubectx-checksums.txt "https://github.com/ahmetb/kubectx/releases/download/${KUBECTX_VERSION}/checksums.txt"
for tool in kubectx kubens; do
  KT="${tool}_${KUBECTX_VERSION}_linux_${KCTX_ARCH}.tar.gz"
  get -o "$KT" "https://github.com/ahmetb/kubectx/releases/download/${KUBECTX_VERSION}/${KT}"
  grep " ${KT}\$" kubectx-checksums.txt | sha256sum -c -
  tar -xzf "$KT" "$tool"
done

case "$TARGETARCH" in amd64) TRIVY_ARCH=64bit KL_SUFFIX="" KL_SHA="$KUBE_LINTER_SHA256_AMD64" ;; arm64) TRIVY_ARCH=ARM64 KL_SUFFIX=_arm64 KL_SHA="$KUBE_LINTER_SHA256_ARM64" ;; esac
TV="trivy_${TRIVY_VERSION}_Linux-${TRIVY_ARCH}.tar.gz"
get -o "$TV" "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/${TV}"
get "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/trivy_${TRIVY_VERSION}_checksums.txt" | grep " ${TV}\$" | sha256sum -c -
tar -xzf "$TV" trivy
SY="syft_${SYFT_VERSION}_linux_${TARGETARCH}.tar.gz"
get -o "$SY" "https://github.com/anchore/syft/releases/download/v${SYFT_VERSION}/${SY}"
get "https://github.com/anchore/syft/releases/download/v${SYFT_VERSION}/syft_${SYFT_VERSION}_checksums.txt" | grep " ${SY}\$" | sha256sum -c -
tar -xzf "$SY" syft
get -o cosign "https://github.com/sigstore/cosign/releases/download/${COSIGN_VERSION}/cosign-linux-${TARGETARCH}"
get "https://github.com/sigstore/cosign/releases/download/${COSIGN_VERSION}/cosign_checksums.txt" | grep -E " cosign-linux-${TARGETARCH}\$" | sed "s# cosign-linux-${TARGETARCH}\$# cosign#" | sha256sum -c -
KS="kubesec_linux_${TARGETARCH}.tar.gz"
get -o "$KS" "https://github.com/controlplaneio/kubesec/releases/download/${KUBESEC_VERSION}/${KS}"
get "https://github.com/controlplaneio/kubesec/releases/download/${KUBESEC_VERSION}/kubesec_checksums.txt" | grep " ${KS}\$" | sha256sum -c -
tar -xzf "$KS" kubesec
mkdir -p /lab-opt/kubesec-schemas/master-standalone-strict
for kind in $KUBESEC_KINDS; do
  get -o "/lab-opt/kubesec-schemas/master-standalone-strict/$kind.json" \
    "https://raw.githubusercontent.com/yannh/kubernetes-json-schema/${KUBESEC_SCHEMA_COMMIT}/master-standalone-strict/$kind.json"
done
echo "${KUBESEC_SCHEMAS_SHA256}  -" > /tmp/kubesec-schemas.sha256
(cd /lab-opt/kubesec-schemas/master-standalone-strict && for kind in $KUBESEC_KINDS; do cat "$kind.json"; done) | sha256sum -c /tmp/kubesec-schemas.sha256
KL="kube-linter-linux${KL_SUFFIX}.tar.gz"
get -o "$KL" "https://github.com/stackrox/kube-linter/releases/download/${KUBE_LINTER_VERSION}/${KL}"
echo "${KL_SHA}  ${KL}" | sha256sum -c -
tar -xzf "$KL" kube-linter
get -o bom "https://github.com/kubernetes-sigs/bom/releases/download/${BOM_VERSION}/bom-${TARGETARCH}-linux"
get "https://github.com/kubernetes-sigs/bom/releases/download/${BOM_VERSION}/checksums.txt" | grep -E " bom-${TARGETARCH}-linux\$" | sed "s# bom-${TARGETARCH}-linux\$# bom#" | sha256sum -c -
CC="cilium-linux-${TARGETARCH}.tar.gz"
get -o "$CC" "https://github.com/cilium/cilium-cli/releases/download/${CILIUM_CLI_VERSION}/${CC}"
get "https://github.com/cilium/cilium-cli/releases/download/${CILIUM_CLI_VERSION}/${CC}.sha256sum" | sha256sum -c -
tar -xzf "$CC" cilium
IT="istio-${ISTIO_VERSION}-linux-${TARGETARCH}.tar.gz"
get -o "$IT" "https://github.com/istio/istio/releases/download/${ISTIO_VERSION}/${IT}"
get "https://github.com/istio/istio/releases/download/${ISTIO_VERSION}/${IT}.sha256" | sha256sum -c -
tar -xzf "$IT"
mv "istio-${ISTIO_VERSION}/bin/istioctl" istioctl
rm -rf "istio-${ISTIO_VERSION}/bin" "istio-${ISTIO_VERSION}/tools"
mv "istio-${ISTIO_VERSION}" "/lab-opt/istio-${ISTIO_VERSION}"
ln -s "istio-${ISTIO_VERSION}" /lab-opt/istio
case "$TARGETARCH" in amd64) GCR_ARCH=x86_64 ;; *) GCR_ARCH=$TARGETARCH ;; esac
GCR="go-containerregistry_Linux_${GCR_ARCH}.tar.gz"
get -o "$GCR" "https://github.com/google/go-containerregistry/releases/download/${CRANE_VERSION}/${GCR}"
get "https://github.com/google/go-containerregistry/releases/download/${CRANE_VERSION}/checksums.txt" | grep " ${GCR}\$" | sha256sum -c -
tar -xzf "$GCR" crane
install -m 0755 syft cosign kube-linter bom cilium istioctl crane /out/
mkdir -p /lab-opt/ingress-nginx
get -o /tmp/ingress-nginx.yaml "https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-${INGRESS_NGINX_VERSION}/deploy/static/provider/baremetal/deploy.yaml"
echo "${INGRESS_NGINX_SHA256}  /tmp/ingress-nginx.yaml" | sha256sum -c -
# Images by tag, as the controller loads them; fixed node ports, so that a lab's text can name them.
sed -E -e 's#(image: [^@]+)@sha256:[0-9a-f]+#\1#' \
  -e 's#^(    targetPort: http)$#\1\n    nodePort: 30880#' -e 's#^(    targetPort: https)$#\1\n    nodePort: 30443#' \
  /tmp/ingress-nginx.yaml > "/lab-opt/ingress-nginx/ingress-nginx-${INGRESS_NGINX_VERSION}.yaml"
if grep -q '@sha256' /lab-opt/ingress-nginx/*.yaml; then echo 'an ingress-nginx image is still pinned by digest'; exit 1; fi
[ "$(grep -cE 'nodePort: 30(880|443)$' "/lab-opt/ingress-nginx/ingress-nginx-${INGRESS_NGINX_VERSION}.yaml")" = 2 ] || { echo 'ingress-nginx node ports not set'; exit 1; }
mkdir -p /lab-opt/policy-engines
get -o /tmp/kyverno.yaml "https://github.com/kyverno/kyverno/releases/download/${KYVERNO_VERSION}/install.yaml"
echo "${KYVERNO_SHA256}  /tmp/kyverno.yaml" | sha256sum -c -
sed 's#image: "reg.kyverno.io/kyverno/#image: "ghcr.io/kyverno/#' /tmp/kyverno.yaml > "/lab-opt/policy-engines/kyverno-${KYVERNO_VERSION}.yaml"
get -o "/lab-opt/policy-engines/gatekeeper-${GATEKEEPER_VERSION}.yaml" "https://raw.githubusercontent.com/open-policy-agent/gatekeeper/${GATEKEEPER_VERSION}/deploy/gatekeeper.yaml"
echo "${GATEKEEPER_SHA256}  /lab-opt/policy-engines/gatekeeper-${GATEKEEPER_VERSION}.yaml" | sha256sum -c -
if grep -q 'image: "reg.kyverno.io' /lab-opt/policy-engines/*; then echo 'a Kyverno image still points at reg.kyverno.io'; exit 1; fi
mkdir -p /lab-lib/trivy /lab-lib/kubesec && install -m 0755 trivy /lab-lib/trivy/trivy && install -m 0755 kubesec /lab-lib/kubesec/kubesec

if [ "$INSTALL_HELM" = "true" ]; then
  HT="helm-${HELM_VERSION}-linux-${TARGETARCH}.tar.gz"
  get -o "$HT" "https://get.helm.sh/${HT}"
  echo "$(get "https://get.helm.sh/${HT}.sha256sum" | cut -d' ' -f1)  ${HT}" | sha256sum -c -
  tar -xzf "$HT" --strip-components=1 "linux-${TARGETARCH}/helm"
  mv helm /out/

  # Charts and operators: the lab clusters have no internet access, so the Helm labs install from a chart
  # repository that a lab's setup publishes inside the cluster (lab-chart-repo) out of /opt/charts. It holds
  # Larkspur's own charts, storefront (three versions) and stock-sync (two), from platform/lab-image/charts (packaged
  # in the next step), and the upstream metrics-server and cert-manager charts. The operator lab installs the
  # RabbitMQ Cluster Operator from its release manifest in /opt/operators.
  mkdir -p /lab-opt/charts /lab-opt/operators
  MS="metrics-server-${METRICS_SERVER_CHART_VERSION}.tgz"
  get -o "/lab-opt/charts/$MS" "https://github.com/kubernetes-sigs/metrics-server/releases/download/metrics-server-helm-chart-${METRICS_SERVER_CHART_VERSION}/${MS}"
  echo "${METRICS_SERVER_CHART_SHA256}  /lab-opt/charts/$MS" | sha256sum -c -
  CM="cert-manager-${CERT_MANAGER_CHART_VERSION}.tgz"
  get -o "/lab-opt/charts/$CM" "https://charts.jetstack.io/charts/${CM}"
  echo "${CERT_MANAGER_CHART_SHA256}  /lab-opt/charts/$CM" | sha256sum -c -
  RO="/lab-opt/operators/rabbitmq-cluster-operator-${RABBITMQ_OPERATOR_VERSION}.yaml"
  get -o "$RO" "https://github.com/rabbitmq/cluster-operator/releases/download/v${RABBITMQ_OPERATOR_VERSION}/cluster-operator.yml"
  echo "${RABBITMQ_OPERATOR_SHA256}  $RO" | sha256sum -c -
  chmod -R a+rX /lab-opt
fi
install -m 0755 kubectl ttyd chainsaw kubectx kubens /out/
mkdir -p /lab-opt/crds
get -o /lab-opt/crds/vpa-crds.yaml "https://raw.githubusercontent.com/kubernetes/autoscaler/vertical-pod-autoscaler-${VPA_VERSION}/vertical-pod-autoscaler/deploy/vpa-v1-crd-gen.yaml"
echo "${VPA_CRD_SHA256}  /lab-opt/crds/vpa-crds.yaml" | sha256sum -c -
chmod -R a+rX /lab-opt
SH
# Larkspur's own charts change with the labs, so they are packaged after the downloads: editing a chart reuses the
# downloaded binaries instead of fetching them all again.
RUN --mount=type=bind,source=charts,target=/tmp/chart-src <<'SH'
set -eu
[ -x /out/helm ] || exit 0
for chart in /tmp/chart-src/*/; do /out/helm package "$chart" -d /lab-opt/charts >/dev/null; done
/out/helm repo index /lab-opt/charts
chmod -R a+rX /lab-opt/charts
SH

# --- Runtime ----------------------------------------------------------------------------------------------------
FROM ubuntu:${UBUNTU_VERSION}
ARG APT_MIRROR=
# Learner tools only; no recommends, no docs/man pages, apt lists removed in the same layer.
RUN --mount=type=bind,source=apt-install.sh,target=/tmp/apt-install.sh <<'SH'
set -eu
printf '%s\n' 'path-exclude=/usr/share/doc/*' 'path-include=/usr/share/doc/*/copyright' 'path-exclude=/usr/share/man/*' \
  'path-exclude=/usr/share/info/*' 'path-exclude=/usr/share/locale/*' 'path-include=/usr/share/locale/locale.alias' \
  > /etc/dpkg/dpkg.cfg.d/01-slim
sh /tmp/apt-install.sh \
  bash-completion ca-certificates curl dnsutils iproute2 iputils-ping jq less nano netcat-openbsd openssh-client tmux vim
apt-get clean
rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt/* /var/log/dpkg.log
SH
COPY --from=downloads /lab-opt/ /opt/
COPY --from=downloads /out/ /usr/local/bin/
# Trivy with the lab defaults: the database the controller shares read-only at /var/lib/trivy, never a download (ADR 0040).
COPY --from=downloads /lab-lib/ /usr/local/lib/
COPY --chmod=0755 trivy-wrapper.sh /usr/local/bin/trivy
COPY --chmod=0755 kubesec-wrapper.sh /usr/local/bin/kubesec
RUN useradd --create-home --shell /bin/bash candidate \
 && mkdir -p /etc/bash_completion.d && kubectl completion bash > /etc/bash_completion.d/kubectl \
 && if command -v helm >/dev/null; then helm completion bash > /etc/bash_completion.d/helm; fi \
 && for t in trivy syft cosign cilium bom istioctl crane; do "$t" completion bash > "/etc/bash_completion.d/$t"; done \
 && printf '%s\n' 'source /etc/bash_completion' 'alias k=kubectl' 'complete -o default -F __start_kubectl k' \
      'export KUBECONFIG=$HOME/.kube/config' 'export EDITOR=vim' >> /home/candidate/.bashrc
# ssh to the nodes of a kubeadm lab cluster (`ssh node01`), with the key the controller installs per session. The
# nodes are new containers every time, so their host keys are not remembered or asked about.
RUN printf '%s\n' 'Host *' '  StrictHostKeyChecking no' '  UserKnownHostsFile /dev/null' '  LogLevel ERROR' > /etc/ssh/ssh_config.d/lfct.conf
COPY --chmod=0755 entrypoint.sh /usr/local/bin/lab-entrypoint
COPY --chmod=0755 lab-chart-repo.sh /usr/local/bin/lab-chart-repo
COPY --chmod=0755 lab-probe.sh /usr/local/bin/lab-probe
COPY --chmod=0644 tmux.conf /etc/tmux.conf

# Line editing keys (Home/End, Ctrl+Left/Right, Ctrl+Delete...) as a desktop terminal on Ubuntu has them.
COPY --chmod=0644 inputrc /etc/inputrc
# Starts as root: the entrypoint installs the kubeconfigs for both users, then ttyd runs the learner's shell as
# "candidate" (su), and the grader role only idles for `docker exec`.
ENTRYPOINT ["/usr/local/bin/lab-entrypoint"]
CMD ["workstation"]
