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
#     (apt-get install kubeadm=..., kubeadm upgrade apply, kubelet) works with no internet.
#
# The two versions must be tags of kindest/node, one minor version apart.
# Behind a TLS-inspecting proxy, pass its CA as a build secret:
#   docker build --secret id=extra_ca,src=/path/to/ca.crt ...

ARG KUBERNETES_VERSION=v1.36.4
ARG NEXT_KUBERNETES_VERSION=v1.37.0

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
  tar -xf /next/images.tar -C "$dir" blobs
  ok=0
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
# The etcd client tools, matching the etcd that kubeadm runs for these Kubernetes versions.
ARG ETCD_VERSION=v3.6.8

RUN <<'SH'
set -eu
printf '%s\n' 'Acquire::Retries "5";' 'Acquire::http::Timeout "30";' 'Acquire::https::Timeout "30";' > /etc/apt/apt.conf.d/80-retries
attempts=5 n=1 delay=10
until apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    bash-completion ca-certificates iputils-ping less netcat-openbsd openssh-server sudo vim; do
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
SH

RUN --mount=type=secret,id=extra_ca,required=false <<'SH'
set -eu
CA=""; [ -s /run/secrets/extra_ca ] && CA="--cacert /run/secrets/extra_ca"
cd /tmp
T="etcd-${ETCD_VERSION}-linux-${TARGETARCH}.tar.gz"
get() { curl -fsSL --connect-timeout 20 --retry 5 --retry-delay 3 --retry-all-errors $CA "$@"; }
get -o "$T" "https://github.com/etcd-io/etcd/releases/download/${ETCD_VERSION}/${T}"
get "https://github.com/etcd-io/etcd/releases/download/${ETCD_VERSION}/SHA256SUMS" | grep " ${T}\$" | sha256sum -c -
tar -xzf "$T" --strip-components=1 -C /usr/local/bin "etcd-${ETCD_VERSION}-linux-${TARGETARCH}/etcdctl" "etcd-${ETCD_VERSION}-linux-${TARGETARCH}/etcdutl"
rm -f "$T"
etcdctl version
SH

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
