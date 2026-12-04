# 0036. Starting files on the workstation, and offline charts and operators for labs

Date: 2026-12-04
Status: Accepted

## Context

The CKA curriculum asks for Helm and Kustomize ("use Helm and Kustomize to install cluster components") and for
operators ("understand CRDs, install and configure operators"). The course has lessons for both (200-205, 90-92)
but no labs, for three reasons:

- **Kustomize works on folders.** An overlay lab needs a base and an overlay on the learner's disk. A lab could
  only shape the cluster (`seed`, and `setup` in the grader), never the workstation.
- **Helm needs a chart repository.** Lab clusters and workstations have no internet access, and the lab tools image
  shipped Helm 3, which reached end of life in 2026 while the lessons teach Helm 4.
- **An operator lab needs the operator's manifest and images.** The images must load like any lab image (from
  Docker Hub, with the `LAB_IMAGE_MIRROR` fallback), and the manifest must be on the workstation.

## Decision

1. **`workstationSetup`**: an optional lab field, shell run once on the workstation as `candidate`, in their home
   folder, after `setup` and once the terminal is up (the kubeconfig is in place). It writes the files a task starts
   from. It is stored in the new column `lab.workstation_setup` (curriculum migration 0013) and edited in the admin
   lab form. A failure stops the boot like a failing `setup`.
2. **Charts are baked into the lab tools image** under `/opt/charts`, packaged with an index at build time:
   Larkspur's own chart `storefront` (platform/lab-image/charts, three versions, the last with an image that does
   not exist, for rollback labs) and upstream charts pinned by checksum (metrics-server 3.14.0). The script
   `lab-chart-repo`, run in a lab's `setup`, serves them inside the cluster (nginx, a ConfigMap, NodePort 30080),
   so that `helm repo add larkspur http://k8s:30080`, `helm search repo` and upgrades by version work as on a real
   cluster.
3. **Helm 4** (v4.3.2) replaces Helm 3 in the image.
4. **Operator manifests are baked into the image** under `/opt/operators`, pinned by checksum. The first is the
   RabbitMQ Cluster Operator 2.19.2: the last release whose image is on Docker Hub, which keeps it inside the image
   mirror fallback. CloudNativePG was considered, but its images are on ghcr.io only.

## Consequences

- A lab that uses Helm, `/opt/charts` or `/opt/operators` needs the rebuilt lab tools image
  (`docker compose build lab-tools`). The image grows by about half a megabyte.
- Adding a chart is adding a folder (or a pinned download) to platform/lab-image; labs still name their images.
- The chart repository is visible to the learner as the namespace `chart-mirror`, like any other service of the
  lab. Nothing grades it.
- Workstation files are plain files the learner owns, so a check that must know the original (a base that must not
  change) compares checksums written into the check.
