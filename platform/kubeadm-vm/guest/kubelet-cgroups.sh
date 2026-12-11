#!/bin/sh
# kubelet's cgroups in the microVM (replaces kind's create-kubelet-cgroup-v2.sh, which expects to run in a container
# whose top cgroup holds no process: on a real boot the kernel's threads live there). kubeadm's configuration puts
# the kubelet under /kubelet (cgroupRoot) and its pods under kubelet.slice; both need every controller.
set -eu
enable() { sed -e 's/ / +/g' -e 's/^/+/' < "/sys/fs/cgroup/$1/cgroup.controllers" > "/sys/fs/cgroup/$1/cgroup.subtree_control"; }
enable /
for group in kubelet kubelet.slice; do
  mkdir -p "/sys/fs/cgroup/$group"
  enable "$group"
done
