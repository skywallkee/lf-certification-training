# syntax=docker/dockerfile:1.7
# Node image for kubeadm labs: one container per node, running systemd, containerd and the kubelet, on which the
# lab controller runs a real `kubeadm init` or `kubeadm join`. Built on the node image of the kind project, which
# already solves systemd and containerd inside Docker and carries the control plane images of its version.
#
# Added for the labs:
#   - an ssh server and a "candidate" user with sudo, so that the learner reaches a node as in the exam
#     (`ssh node01`, then `sudo -i`);
#   - etcdctl and etcdutl on every node, for the backup and restore labs;
#   - ping and nc, for the labs on Linux networking (routes, network namespaces, bridges);
#   - the Calico and Flannel release manifests in /opt/cni-manifests, for the labs that install a network add-on;
#   - a local apt repository with kubeadm, kubelet and kubectl packages of this version and of the next minor
#     version, plus the next version's control plane images in containerd, so that a cluster upgrade
#     (apt-get install kubeadm=..., kubeadm upgrade apply, kubelet) works with no internet;
#   - the security tools of the CKS labs, installed and switched off: Falco (systemd unit falco-modern-bpf, not
#     enabled), gVisor (the runsc runtime handler in containerd, for a RuntimeClass), AppArmor's apparmor_parser,
#     Trivy (a wrapper that reads the shared vulnerability database the controller mounts, see ADR 0040) and kube-bench with
#     its CIS benchmark files; Sysdig, and Docker Engine on the node's containerd (ADR 0044);
#   - lfct-labsvc, the services some CKS labs start: an ImagePolicyWebhook backend and a cloud-style instance
#     metadata service on 169.254.169.254 (ADR 0042).
#
# The two versions must be tags of kindest/node, one minor version apart.
# Behind a TLS-inspecting proxy, pass its CA as a build secret:
#   docker build --secret id=extra_ca,src=/path/to/ca.crt ...

ARG KUBERNETES_VERSION=v1.36.4
ARG NEXT_KUBERNETES_VERSION=v1.37.0
# Falco comes out of its own image on Docker Hub: the binary links only glibc, which the node has.
ARG FALCO_VERSION=0.45.2

# Cilium's chart, rendered once here into the manifest a cluster with `cni: cilium` applies (lab-controller config.ts
# CILIUM_VERSION and CILIUM_IMAGES name the same version and images).
ARG CILIUM_VERSION=v1.20.5
ARG HELM_IMAGE=alpine/helm:4.3.3
# Go for lfct-labsvc (labsvc/), the lab services the node runs on demand: standard library only, so no module download.
ARG GO_IMAGE=golang:1.27-alpine

# --- Cilium: the release's chart rendered for a kubeadm lab cluster -------------------------------------------------
FROM ${HELM_IMAGE} AS cilium
ARG CILIUM_VERSION
# Images by tag (the controller loads them by tag; nodes are offline), never pulled, and no Hubble TLS (helm would
# bake one random CA into the image). Hubble is on, so `hubble observe` in a Cilium agent shows its node's flows (ADR 0045).
# kube-proxy stays: Cilium runs beside it, as on most exam clusters.
RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
[ -s /run/secrets/extra_ca ] && export GIT_SSL_CAINFO=/run/secrets/extra_ca
for attempt in 1 2 3 4; do
  rm -rf /src
  git clone -q --depth 1 --filter=blob:none --sparse --branch "${CILIUM_VERSION}" https://github.com/cilium/cilium.git /src \
    && git -C /src sparse-checkout set install/kubernetes/cilium && break
  [ "$attempt" -lt 4 ] || exit 1
  sleep $((attempt * 5))
done
helm template cilium /src/install/kubernetes/cilium --namespace kube-system \
  --set ipam.mode=kubernetes \
  --set operator.replicas=1 \
  --set hubble.enabled=true --set hubble.tls.enabled=false \
  --set image.useDigest=false --set image.pullPolicy=IfNotPresent \
  --set operator.image.useDigest=false --set operator.image.pullPolicy=IfNotPresent \
  --set envoy.image.useDigest=false --set envoy.image.pullPolicy=IfNotPresent \
  > "/cilium-${CILIUM_VERSION}.yaml"
grep -q "image: \"quay.io/cilium/cilium:${CILIUM_VERSION}\"" "/cilium-${CILIUM_VERSION}.yaml"
! grep -E 'image: .*@sha256' "/cilium-${CILIUM_VERSION}.yaml"
SH

# --- Falco: binary, rules and its container plugin -----------------------------------------------------------------
# --- lfct-labsvc: ImagePolicyWebhook backend and instance metadata service, tested while it is built ----------------
FROM ${GO_IMAGE} AS labsvc
WORKDIR /src
COPY labsvc/ ./
RUN CGO_ENABLED=0 go test ./... && CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /lfct-labsvc .

FROM falcosecurity/falco:${FALCO_VERSION} AS falco

# --- Sysdig, built from source with one probe fix (ADR 0044) ------------------------------------------------------
# Sysdig 0.41.4 (the latest release) on its own falcosecurity/libs 0.21.0, with upstream libs commit acaf2de applied:
# kernels with "bpf: Mark signal tracepoint siginfo arguments as scalar" (Ubuntu 24.04's 6.8 among them) reject the
# released probe's signal_deliver program, and with it the whole modern eBPF probe. Built on Ubuntu 24.04 (its
# archive works behind the same proxies as the node build); every library but glibc goes along in
# /usr/local/lib/sysdig, so the binaries run on the node's Debian.
FROM ubuntu:24.04 AS sysdig
ARG SYSDIG_COMMIT=7f09646f010f257f3854bc7a6cfbf432c85897d3
ARG LIBS_COMMIT=1dcb369c20625db51f6cdca3e62435f61449eacb
RUN sed -i 's|https://|http://|g' /etc/apt/sources.list.d/ubuntu.sources \
 && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    build-essential cmake git ca-certificates pkg-config clang llvm linux-tools-common linux-tools-generic patchelf \
    libbpf-dev libelf-dev zlib1g-dev libjsoncpp-dev libtbb-dev libre2-dev libluajit-5.1-dev libyaml-cpp-dev \
    libncurses-dev libssl-dev libcurl4-openssl-dev nlohmann-json3-dev libzstd-dev uthash-dev libcxxopts-dev \
 && rm -rf /var/lib/apt/lists/*
COPY sysdig/signal-deliver-core-read.patch /src/
RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
[ -s /run/secrets/extra_ca ] && git config --global http.sslCAInfo /run/secrets/extra_ca
cd /src
fetch() { mkdir "$1" && git -C "$1" init -q && git -C "$1" fetch -q --depth 1 "$2" "$3" && git -C "$1" checkout -q FETCH_HEAD; }
fetch sysdig https://github.com/draios/sysdig.git "$SYSDIG_COMMIT"
fetch libs https://github.com/falcosecurity/libs.git "$LIBS_COMMIT"
git -C libs apply /src/signal-deliver-core-read.patch
mkdir build
# Prefix /usr: the binaries look for the chisels and plugins (the .deb's, below) in /usr/share/sysdig.
cmake -S sysdig -B build -DCMAKE_BUILD_TYPE=Release -DSYSDIG_VERSION=0.41.4 -DCMAKE_INSTALL_PREFIX=/usr \
  -DUSE_BUNDLED_DEPS=OFF -DUSE_BUNDLED_FALCOSECURITY_LIBS=ON -DFALCOSECURITY_LIBS_SOURCE_DIR=/src/libs \
  -DDRIVER_SOURCE_DIR=/src/libs/driver -DBUILD_DRIVER=OFF -DBUILD_SYSDIG_MODERN_BPF=ON \
  -DBUILD_LIBSCAP_EXAMPLES=OFF -DBUILD_LIBSINSP_EXAMPLES=OFF -DCREATE_TEST_TARGETS=OFF \
  -DMODERN_BPFTOOL_EXE="$(ls /usr/lib/linux-tools/*/bpftool | head -n 1)" >/dev/null
make -C build -j"$(nproc)" sysdig csysdig >/dev/null
mkdir -p /out/bin /out/lib
cp build/userspace/sysdig/sysdig build/userspace/sysdig/csysdig /out/bin/
for b in /out/bin/*; do
  ldd "$b" | awk '/=> \//{ print $3 }' | grep -vE '/(libc|libm|libpthread|libdl|librt|ld-linux-x86-64)\.so' \
    | xargs -r cp -Lu -t /out/lib/
  # DT_RPATH rather than RUNPATH: it also finds the libraries that the bundled libraries load (libelf's libzstd).
  patchelf --force-rpath --set-rpath /usr/local/lib/sysdig "$b"
done
/out/bin/sysdig --version
rm -rf /src/build
SH

# --- The next minor version: its binaries and its control plane images -------------------------------------------
FROM kindest/node:${NEXT_KUBERNETES_VERSION} AS next
RUN <<'SH'
set -eu
mkdir -p /next/bin
cp /usr/bin/kubeadm /usr/bin/kubelet /usr/bin/kubectl /next/bin/
# The images live in containerd's store; containerd has to run to export them.
containerd >/tmp/containerd.log 2>&1 &
for _ in $(seq 1 60); do ctr version >/dev/null 2>&1 && break; sleep 1; done
images=$(ctr -n k8s.io images ls -q | grep -E '^registry\.k8s\.io/(kube-(apiserver|controller-manager|scheduler|proxy)|etcd|coredns/coredns|pause):')
[ -n "$images" ] || { echo "no control plane images found in the next version's node image"; cat /tmp/containerd.log; exit 1; }
# Each blob in the archive is checked against its digest: a CI build once got an archive with an empty blob
# ("short read") that only failed later, when the node stage imported it. A damaged archive is exported again.
intact() {
  dir=$(mktemp -d)
  ok=0
  # A cut-off archive ("Unexpected EOF") counts as damaged too: the blobs that did come out can all be intact.
  tar -xf /next/images.tar -C "$dir" || { echo "the archive is cut off"; ok=1; }
  # ctr import reads index.json first ("unrecognized image format" without it, seen once in CI).
  grep -q '"manifests"' "$dir/index.json" 2>/dev/null || { echo "no index.json in the archive"; ok=1; }
  for blob in "$dir"/blobs/sha256/*; do
    [ "$(sha256sum "$blob" | cut -d' ' -f1)" = "${blob##*/}" ] || { echo "damaged blob ${blob##*/}"; ok=1; }
  done
  rm -rf "$dir"
  return "$ok"
}
for attempt in 1 2 3; do
  # shellcheck disable=SC2086
  ctr -n k8s.io images export /next/images.tar $images
  intact && break
  [ "$attempt" -lt 3 ] || { echo "the next version's images could not be exported intact"; exit 1; }
  echo "exporting the next version's images again"
  sleep 2
done
kubeadm version -o short > /next/version
SH

# --- The node ----------------------------------------------------------------------------------------------------
FROM kindest/node:${KUBERNETES_VERSION}
ARG TARGETARCH=amd64
# The etcd client tools and the etcd server binary, matching the etcd that kubeadm runs for these Kubernetes versions.
ARG ETCD_VERSION=v3.6.8

RUN <<'SH'
set -eu
printf '%s\n' 'Acquire::Retries "5";' 'Acquire::http::Timeout "30";' 'Acquire::https::Timeout "30";' > /etc/apt/apt.conf.d/80-retries
attempts=5 n=1 delay=10
until apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    apparmor bash-completion bzip2 ca-certificates iputils-ping less netcat-openbsd openssh-server sudo vim \
    inetutils-inetd inetutils-telnetd rpcbind ufw vsftpd; do
  [ "$n" -lt "$attempts" ] || { echo "apt: still failing after $attempts attempts" >&2; exit 1; }
  echo "apt: attempt $n/$attempts failed, retrying in ${delay}s" >&2
  rm -rf /var/lib/apt/lists/*; sleep "$delay"; n=$((n + 1)) delay=$((delay * 2))
done
# kind ships only the CNI plugins kindnet needs (ptp, host-local, loopback, portmap). Flannel delegates to the
# bridge plugin, so take that one binary out of Debian's package, without installing the package (no units, no
# scripts) and without replacing kind's own binaries.
(cd /tmp && apt-get download containernetworking-plugins && dpkg-deb -x containernetworking-plugins_*.deb cni-deb)
cp -n /tmp/cni-deb/usr/lib/cni/bridge /opt/cni/bin/bridge
rm -rf /tmp/cni-deb /tmp/containernetworking-plugins_*.deb
apt-get clean
rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt/* /var/log/dpkg.log
# Services a hardened node should not run, for the CKS labs on the host OS footprint and open ports (ADR 0045): FTP
# (vsftpd), telnet (inetutils-telnetd under inetd) and rpcbind. Installed and off: a lab turns on the ones it wants
# the learner to find (`systemctl enable --now vsftpd`), and the learner stops, disables or purges them (dpkg needs no
# network). ufw is there to firewall a node, off as on a fresh Ubuntu server.
systemctl disable vsftpd.service inetutils-inetd.service rpcbind.service rpcbind.socket >/dev/null 2>&1
for unit in vsftpd.service inetutils-inetd.service rpcbind.service rpcbind.socket; do
  if systemctl is-enabled --quiet "$unit" 2>/dev/null; then echo "$unit is still enabled"; exit 1; fi
done
grep -q '^ENABLED=no' /etc/ufw/ufw.conf
# Pod traffic is routed through the node: ufw's default would drop it once enabled. Forwarding stays allowed, as
# guides for Kubernetes nodes set it; the labs filter what reaches the node itself.
sed -i 's/^DEFAULT_FORWARD_POLICY=.*/DEFAULT_FORWARD_POLICY="ACCEPT"/' /etc/default/ufw
grep -q '^DEFAULT_FORWARD_POLICY="ACCEPT"' /etc/default/ufw
# The base image's policy-rc.d (exit 101) keeps package scripts from starting or stopping services during an image
# build. On a running node it would also keep `apt-get purge vsftpd` from stopping the server it removes, which a
# real server's apt does: the node behaves like one.
rm -f /usr/sbin/policy-rc.d
SH

RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
CA=""; [ -s /run/secrets/extra_ca ] && CA="--cacert /run/secrets/extra_ca"
cd /tmp
T="etcd-${ETCD_VERSION}-linux-${TARGETARCH}.tar.gz"
get() { curl -fsSL --connect-timeout 20 --retry 5 --retry-delay 3 --retry-all-errors $CA "$@"; }
get -o "$T" "https://github.com/etcd-io/etcd/releases/download/${ETCD_VERSION}/${T}"
get "https://github.com/etcd-io/etcd/releases/download/${ETCD_VERSION}/SHA256SUMS" | grep " ${T}\$" | sha256sum -c -
tar -xzf "$T" --strip-components=1 -C /usr/local/bin "etcd-${ETCD_VERSION}-linux-${TARGETARCH}/etcdctl" "etcd-${ETCD_VERSION}-linux-${TARGETARCH}/etcdutl" "etcd-${ETCD_VERSION}-linux-${TARGETARCH}/etcd"
rm -f "$T"
etcdctl version && etcd --version >/dev/null
SH

# The CKS security tools. Trivy and kube-bench are checksum-verified GitHub releases; gVisor comes from its own
# release bucket, with the SHA-512 published next to it. A newer gVisor is a folder name under
# https://storage.googleapis.com/gvisor/releases/release/ (dates, YYYYMMDD).
ARG TRIVY_VERSION=0.77.0
ARG KUBE_BENCH_VERSION=0.17.0
ARG GVISOR_RELEASE=20261130
RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
CA=""; [ -s /run/secrets/extra_ca ] && CA="--cacert /run/secrets/extra_ca"
get() { curl -fsSL --connect-timeout 20 --retry 5 --retry-delay 3 --retry-all-errors $CA "$@"; }
cd /tmp
case "$TARGETARCH" in amd64) TRIVY_ARCH=64bit GVISOR_ARCH=x86_64 ;; arm64) TRIVY_ARCH=ARM64 GVISOR_ARCH=aarch64 ;; *) echo "unsupported arch $TARGETARCH"; exit 1 ;; esac

T="trivy_${TRIVY_VERSION}_Linux-${TRIVY_ARCH}.tar.gz"
get -o "$T" "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/${T}"
get "https://github.com/aquasecurity/trivy/releases/download/v${TRIVY_VERSION}/trivy_${TRIVY_VERSION}_checksums.txt" | grep " ${T}\$" | sha256sum -c -
mkdir -p /usr/local/lib/trivy
tar -xzf "$T" -C /usr/local/lib/trivy trivy
rm -f "$T"

KB="kube-bench_${KUBE_BENCH_VERSION}_linux_${TARGETARCH}.tar.gz"
get -o "$KB" "https://github.com/aquasecurity/kube-bench/releases/download/v${KUBE_BENCH_VERSION}/${KB}"
get "https://github.com/aquasecurity/kube-bench/releases/download/v${KUBE_BENCH_VERSION}/kube-bench_${KUBE_BENCH_VERSION}_checksums.txt" | grep " ${KB}\$" | sha256sum -c -
mkdir -p /tmp/kb /etc/kube-bench
tar -xzf "$KB" -C /tmp/kb
install -m 0755 /tmp/kb/kube-bench /usr/local/bin/kube-bench
cp -r /tmp/kb/cfg /etc/kube-bench/cfg
rm -rf /tmp/kb "$KB"

GV="https://storage.googleapis.com/gvisor/releases/release/${GVISOR_RELEASE}/${GVISOR_ARCH}/gvisor.tar.bz2"
get -o gvisor.tar.bz2 "$GV"
echo "$(get "${GV}.sha512" | cut -d' ' -f1)  gvisor.tar.bz2" | sha512sum -c -
tar -xjf gvisor.tar.bz2 -C /usr/local/bin runsc containerd-shim-runsc-v1 gvisor-bin
rm -f gvisor.tar.bz2
/usr/local/lib/trivy/trivy --version >/dev/null && kube-bench version >/dev/null && runsc --version >/dev/null
SH

# Sysdig and Docker Engine for the CKS labs, both off until a lab uses them (ADR 0044):
#   - sysdig and csysdig from the stage above, the chisels from the release's .deb, without
#     its packaging (which would pull in dkms to build a kernel module): labs run `sysdig --modern-bpf`, which needs none;
#   - Docker Engine's static binaries and the buildx plugin, on the node's own containerd and runc
#     (`systemctl start docker`), for the labs on image builds, the Docker socket and container hardening.
COPY --from=sysdig /out/bin/ /usr/local/bin/
COPY --from=sysdig /out/lib/ /usr/local/lib/sysdig/
ARG SYSDIG_VERSION=0.41.4
ARG SYSDIG_SHA256=efbd2ac6ebb155d68bc2a2509d02b70d6496ba6d0f11b6e9f0c9f3bd6c41f89d
ARG DOCKER_VERSION=29.10.2
ARG DOCKER_SHA256=6813af07af22b513006ef8c5a06ce9de8e19342274fdd300999ebd11ef5501d9
ARG BUILDX_VERSION=v0.39.1
RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
CA=""; [ -s /run/secrets/extra_ca ] && CA="--cacert /run/secrets/extra_ca"
get() { curl -fsSL --connect-timeout 20 --retry 5 --retry-delay 3 --retry-all-errors $CA "$@"; }
[ "$TARGETARCH" = amd64 ] || { echo "Sysdig and Docker are pinned for amd64 only"; exit 1; }
cd /tmp

get -o sysdig.deb "https://github.com/draios/sysdig/releases/download/${SYSDIG_VERSION}/sysdig-${SYSDIG_VERSION}-x86_64.deb"
echo "${SYSDIG_SHA256}  sysdig.deb" | sha256sum -c -
dpkg-deb -x sysdig.deb /tmp/sysdig
cp -r /tmp/sysdig/usr/share/sysdig /usr/share/sysdig
rm -rf /tmp/sysdig sysdig.deb

get -o docker.tgz "https://download.docker.com/linux/static/stable/x86_64/docker-${DOCKER_VERSION}.tgz"
echo "${DOCKER_SHA256}  docker.tgz" | sha256sum -c -
# Only Docker's own binaries: containerd and runc are the node's.
tar -xzf docker.tgz --strip-components=1 -C /usr/local/bin docker/docker docker/dockerd docker/docker-init docker/docker-proxy
rm -f docker.tgz
B="buildx-${BUILDX_VERSION}.linux-amd64"
get -o "$B" "https://github.com/docker/buildx/releases/download/${BUILDX_VERSION}/${B}"
get "https://github.com/docker/buildx/releases/download/${BUILDX_VERSION}/checksums.txt" | grep " \*${B}\$" | sed 's/ \*/  /' | sha256sum -c -
install -D -m 0755 "$B" /usr/local/lib/docker/cli-plugins/docker-buildx
rm -f "$B"
groupadd --system docker
sysdig --version && docker --version && dockerd --version && docker buildx version
SH
COPY --chmod=0644 docker.service docker.socket /etc/systemd/system/
COPY --chmod=0644 lfct-memlock.conf /etc/systemd/system.conf.d/lfct-memlock.conf

# gVisor as a containerd runtime handler named "runsc", as on the exam's nodes: a RuntimeClass with `handler: runsc`
# runs its pods in gVisor. AppArmor's own service stays off, so that a node never loads the distribution's profiles
# into the host kernel; the labs load theirs with apparmor_parser.
RUN <<'SH'
set -eu
printf '%s\n' '' '# gVisor, for RuntimeClasses with handler runsc (CKS labs).' \
  '[plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runsc]' \
  '  runtime_type = "io.containerd.runsc.v1"' \
  '[plugins."io.containerd.grpc.v1.cri".containerd.runtimes.runsc.options]' \
  '  TypeUrl = "io.containerd.runsc.v1.options"' \
  '  ConfigPath = "/etc/containerd/runsc.toml"' \
  '' '# Per-registry settings in certs.d, such as the plain-HTTP lab registry below (ADR 0045).' \
  '[plugins."io.containerd.grpc.v1.cri".registry]' \
  '  config_path = "/etc/containerd/certs.d"' >> /etc/containerd/config.toml
# A lab that lists the registry image gets a registry at registry:5000 on its network (ADR 0045). It speaks plain
# HTTP, so containerd must be told; the name resolves on every node through Docker's DNS.
mkdir -p /etc/containerd/certs.d/registry:5000
printf '%s\n' 'server = "http://registry:5000"' '' '[host."http://registry:5000"]' '  capabilities = ["pull", "resolve", "push"]' \
  > /etc/containerd/certs.d/registry:5000/hosts.toml
# The kubelet uses the systemd cgroup driver, so its pods' cgroup paths are systemd slices: runsc must use it too.
printf '%s\n' '[runsc_config]' '  systemd-cgroup = "true"' > /etc/containerd/runsc.toml
systemctl mask apparmor.service >/dev/null
SH

# Falco, installed as its Debian package lays it out (binary, /etc/falco, plugins) with the package's systemd unit
# for the modern eBPF probe, which needs no kernel module. Off until a lab starts it (`systemctl start falco`).
COPY --from=falco /usr/bin/falco /usr/bin/falco
COPY --from=falco /etc/falco /etc/falco
COPY --from=falco /usr/share/falco /usr/share/falco
COPY --chmod=0644 falco-modern-bpf.service /etc/systemd/system/falco-modern-bpf.service
COPY --chmod=0644 lfct-securityfs.service /etc/systemd/system/lfct-securityfs.service
# Trivy with the lab defaults: the shared database, never a download (ADR 0040).
COPY --chmod=0755 trivy-wrapper.sh /usr/local/bin/trivy
# The lab services, off until a lab starts them (ADR 0042): `systemctl start lfct-image-policy` (ImagePolicyWebhook
# backend on https://localhost:8443/image_policy) and `systemctl start lfct-metadata` (metadata on 169.254.169.254).
COPY --from=labsvc /lfct-labsvc /usr/local/bin/lfct-labsvc
COPY --chmod=0644 lfct-image-policy.service lfct-metadata.service /etc/systemd/system/
COPY --chmod=0755 metadata-netns.sh /usr/local/lib/lfct/metadata-netns
# The package's alias, `falco`, exists only once the unit is enabled; the link makes `systemctl start falco` work
# while the unit stays off.
RUN ln -s falco-modern-bpf.service /etc/systemd/system/falco.service && systemctl enable lfct-securityfs.service >/dev/null && falco --version >/dev/null
# Sysdig's container plugin: the .deb's panics reading this containerd's CRI answers; Falco's newer one works with
# the Sysdig build and gives it the container and pod fields (ADR 0044).
RUN ln -sf /usr/share/falco/plugins/libcontainer.so /usr/share/sysdig/plugins/libcontainer.so \
 && sysdig -l 2>/dev/null | grep 'container.id' >/dev/null

# Two network add-on manifests for the labs that install one: Calico (enforces NetworkPolicies) and Flannel (does
# not). Both are the upstream release manifests, checksum-verified, with their images pointed at Docker Hub (where
# both projects publish them too), so that a lab loads them like any other image and the mirror fallback works.
ARG CALICO_VERSION=v3.31.3
ARG CALICO_SHA256=4b2e4053abc87427c214128f0e1b065d2f0dbadeb6be4ca3bdc6754e33af0ca7
ARG FLANNEL_VERSION=v0.28.11
ARG FLANNEL_SHA256=bc9e5462c8d09ee79d5bf29cefd9e31a6da109fbdebc358cca957d4ea0328133
RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
CA=""; [ -s /run/secrets/extra_ca ] && CA="--cacert /run/secrets/extra_ca"
get() { curl -fsSL --connect-timeout 20 --retry 5 --retry-delay 3 --retry-all-errors $CA "$@"; }
mkdir -p /opt/cni-manifests
get -o /tmp/calico.yaml "https://raw.githubusercontent.com/projectcalico/calico/${CALICO_VERSION}/manifests/calico.yaml"
echo "${CALICO_SHA256}  /tmp/calico.yaml" | sha256sum -c -
sed 's#image: quay.io/calico/#image: docker.io/calico/#' /tmp/calico.yaml > "/opt/cni-manifests/calico-${CALICO_VERSION}.yaml"
get -o /tmp/flannel.yml "https://github.com/flannel-io/flannel/releases/download/${FLANNEL_VERSION}/kube-flannel.yml"
echo "${FLANNEL_SHA256}  /tmp/flannel.yml" | sha256sum -c -
sed 's#image: ghcr.io/flannel-io/#image: docker.io/flannel/#' /tmp/flannel.yml > "/opt/cni-manifests/kube-flannel-${FLANNEL_VERSION}.yml"
rm -f /tmp/calico.yaml /tmp/flannel.yml
! grep -E 'image: (quay|ghcr)\.io' /opt/cni-manifests/*
SH
# Cilium, for clusters with `cni: cilium` (the controller applies it) and for labs that install it by hand. Its
# images stay on quay.io: Docker Hub lacks cilium-envoy.
ARG CILIUM_VERSION
COPY --from=cilium /cilium-${CILIUM_VERSION}.yaml /opt/cni-manifests/

# The local package repository. Each minor version has a folder shaped like the real one
# (pkgs.k8s.io/core:/stable:/v1.36/deb/), and /etc/apt/sources.list.d/kubernetes.list points at this version's
# folder: an upgrade starts by pointing it at the next one, as on a real server. The packages hold only the
# binary; the kubelet's systemd unit and its kubeadm drop-in are already on the node.
RUN --mount=type=bind,from=next,source=/next,target=/next <<'SH'
set -eu
repo=/opt/pkgs.k8s.io/core/stable
arch=$(dpkg --print-architecture)
package() { # $1 = folder with the binaries, $2 = version such as v1.36.4
  version="${2#v}-1.1"
  minor=$(printf '%s' "$2" | cut -d. -f1,2)
  out="$repo/$minor/deb"
  mkdir -p "$out"
  for name in kubeadm kubelet kubectl; do
    root=$(mktemp -d)
    mkdir -p "$root/DEBIAN" "$root/usr/bin"
    install -m 0755 "$1/$name" "$root/usr/bin/$name"
    printf '%s\n' "Package: $name" "Version: $version" "Architecture: $arch" "Section: admin" "Priority: optional" \
      "Maintainer: LF Cert Trainer labs <labs@localhost>" "Description: Kubernetes $name $2, repackaged for the offline lab repository" > "$root/DEBIAN/control"
    dpkg-deb --build --root-owner-group -Zgzip "$root" "$out/${name}_${version}_${arch}.deb" >/dev/null
    rm -rf "$root"
  done
  # The index apt reads: each package's control fields, plus where the file is and what it must hash to.
  ( cd "$out" && for deb in *.deb; do
      dpkg-deb -f "$deb"
      printf 'Filename: %s\nSize: %s\nSHA256: %s\n\n' "$deb" "$(stat -c %s "$deb")" "$(sha256sum "$deb" | cut -d' ' -f1)"
    done > Packages )
}
package /usr/bin "$(kubeadm version -o short)"
package /next/bin "$(cat /next/version)"

minor=$(kubeadm version -o short | cut -d. -f1,2)
# Only the local repository: `apt-get update` then gives the same answer with or without internet.
mkdir -p /etc/apt/sources.list.d.disabled
mv /etc/apt/sources.list.d/* /etc/apt/sources.list.d.disabled/
echo "deb [trusted=yes] file:$repo/$minor/deb/ /" > /etc/apt/sources.list.d/kubernetes.list
apt-get update
# Installed through apt and held, as the Kubernetes install guide does, so that the upgrade starts with apt-mark unhold.
DEBIAN_FRONTEND=noninteractive apt-get install -y kubeadm kubelet kubectl
apt-mark hold kubeadm kubelet kubectl
rm -rf /var/cache/apt/archives/*.deb

# The next version's control plane images, so that `kubeadm upgrade apply` finds them without a registry.
containerd >/tmp/containerd.log 2>&1 &
pid=$!
for _ in $(seq 1 60); do ctr version >/dev/null 2>&1 && break; sleep 1; done
ctr -n k8s.io images import --no-unpack /next/images.tar >/dev/null
# kubeadm names a newer pause image than the one these node images carry, and runs it in the health check of
# `kubeadm upgrade`. The pause image on the node gets that name too, so that the check needs no registry. Then
# every image either kubeadm asks for must be here.
have() { ctr -n k8s.io images ls -q | grep -qxF "$1"; }
for k in /usr/bin/kubeadm /next/bin/kubeadm; do
  for image in $("$k" config images list --kubernetes-version "$("$k" version -o short)" 2>/dev/null); do
    case "$image" in
      */pause:*) have "$image" || ctr -n k8s.io images tag "$(ctr -n k8s.io images ls -q | grep '^registry\.k8s\.io/pause:' | head -n 1)" "$image" >/dev/null ;;
    esac
    have "$image" || { echo "missing image $image"; exit 1; }
  done
done
kill "$pid"; wait "$pid" || true
rm -f /tmp/containerd.log
SH

COPY --chmod=0644 sshd.conf /etc/ssh/sshd_config.d/lfct.conf
RUN <<'SH'
set -eu
useradd --create-home --shell /bin/bash candidate
echo 'candidate ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/candidate
chmod 0440 /etc/sudoers.d/candidate
install -d -m 0700 -o candidate -g candidate /home/candidate/.ssh
install -d -m 0700 /root/.ssh
# On the control plane node root is the cluster's admin, as after `kubeadm init`; a worker has no such file.
printf '%s\n' 'export KUBECONFIG=/etc/kubernetes/admin.conf' 'export EDITOR=vim' 'source /etc/bash_completion' \
  'source <(kubectl completion bash)' 'alias k=kubectl' 'complete -o default -F __start_kubectl k' >> /root/.bashrc
systemctl enable ssh >/dev/null
SH
