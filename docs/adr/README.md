# Architecture decision records

Short records of decisions that shape the platform, in the format from Michael Nygard's
"Documenting Architecture Decisions": context, decision, consequences. The full reasoning lives in the
[plan](https://claude.ai/artifact/99Eiqhkj36HSbaKaLF61Ye); these records are the part that must stay true
in the code. To change a decision, add a new record that supersedes the old one.

| # | Decision | Status |
|---|----------|--------|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-monorepo-platform-content-infra.md) | One repository with platform, content and infra folders | Accepted |
| [0003](0003-always-on-footprint.md) | Only the web app and Postgres are always on, on Azure | Accepted |
| [0004](0004-on-demand-labs-two-clouds.md) | Labs are disposable VMs on AWS and Azure under monthly caps | Accepted |
| [0005](0005-curriculum-as-data.md) | The curriculum is data, verified against cncf/curriculum | Accepted |
| [0006](0006-typescript-toolchain.md) | TypeScript toolchain and pinned versions | Accepted |
| [0007](0007-local-curriculum-mcp.md) | The curriculum MCP server runs locally over stdio | Accepted |
| [0008](0008-content-from-public-sources-only.md) | Content comes from public sources only | Accepted |
| [0009](0009-phase-1-study-app.md) | Phase 1 study app: shape and shortcuts | Accepted |
| [0010](0010-phase-2-labs-on-local-docker.md) | Phase 2 labs run on local Docker first | Accepted |
| [0011](0011-practical-mock-exam.md) | The practical mock exam is a long lab session with a mode | Accepted |
| [0012](0012-resumable-players-and-image-cache.md) | Players resume from the server, and k3s imports cached images at boot | Accepted |
| [0013](0013-admin-content-authoring.md) | Admins author content in the app; the database copy wins over files | Accepted |
| [0016](0016-readiness-from-all-evidence.md) | Readiness counts labs, mock exams and lessons; review sessions mix certs | Accepted |
| [0019](0019-study-plans-and-reminders.md) | Weekly study plans from the exam date, and opt-in reminder emails | Accepted |
| [0020](0020-admin-analytics-from-existing-tables.md) | Admin analytics are computed from existing tables, with a seeded sample cohort | Accepted |
| [0021](0021-mock-exams-per-exam-format.md) | Mock exams follow each exam's format: CKAD and CKS layouts, and multiple-choice mocks | Accepted |
| [0022](0022-community-discussions.md) | Community discussions under lessons, questions, labs and mock tasks, locked during exams | Accepted |
| [0023](0023-rich-lessons-and-lesson-videos.md) | Rich lessons: diagrams as data, and narrated lesson videos built from the lesson | Proposed |
| [0024](0024-self-hosting-over-tailscale.md) | Self-hosting on a home server over Tailscale, with a waiting line for lab slots | Accepted |
| [0025](0025-sample-set-becomes-test-fixtures.md) | The sample questions, labs and mock exams become test fixtures | Accepted |
| [0026](0026-lesson-reading-and-video-progress.md) | Lesson progress: reading and video tracked apart, either one completes the lesson | Accepted |
| [0027](0027-monitoring-with-gatus.md) | Monitoring with Gatus and a small server-check agent, alerts by email or ntfy | Accepted |
| [0028](0028-lessons-name-their-own-section.md) | Lessons name their own course section in front matter; sections.yaml lists sections only | Accepted |
| [0029](0029-study-calendar.md) | Day-by-day study calendar from the content left, study time per day, and how achievable an exam date is | Accepted |
| [0030](0030-lesson-notes-panel-and-clearer-progress.md) | Lesson notes pinned to the text or the video, Save on the floating bar, a clearer Progress page | Accepted |
| [0031](0031-lesson-labs-goals-and-outcome-checks.md) | Lesson labs: one file per lab linked to lessons, a scenario and goals, outcome checks with guards, several proven solutions | Accepted |
| [0032](0032-traefik-for-ingress-and-gateway-labs.md) | Ingress and Gateway API labs run on the Traefik that k3s ships, switched on per lab and set up for the lessons' manifests | Accepted |
| [0033](0033-multi-node-and-kubeadm-lab-clusters.md) | Lab clusters with worker nodes, and a kubeadm cluster type on kind's node image: static pods, etcd, ssh to nodes, offline upgrade | Accepted |
| [0034](0034-grading-runs-in-the-background.md) | Grading runs in the background with live progress, and a lab's tasks wait for their outcomes side by side | Accepted |
| [0035](0035-public-access-with-tailscale-funnel.md) | Public access with Tailscale Funnel: the terminal under the app's port, docs on 8443 and 10000, and invite-only sign-ups | Accepted |
| [0036](0036-workstation-files-charts-and-operators-for-labs.md) | Labs can put starting files on the workstation (`workstationSetup`), and Helm 4, a chart mirror and operator manifests are baked into the lab tools image | Accepted |
| [0037](0037-bare-kubeadm-nodes-and-a-load-balancer.md) | Bare kubeadm nodes and an HAProxy load balancer, so labs can build a cluster from scratch and join more control plane nodes | Accepted |
| [0038](0038-configurable-mock-exams-from-a-task-pool.md) | Configurable mock exams: a setup screen (time mode, difficulty, domain weights) and exams drawn per attempt from a pool of tasks | Accepted |
| [0039](0039-no-sample-data-in-the-app.md) | No sample data in the app: sample learners, cohort and discussions become e2e fixtures, and a cleanup removes them from older databases | Accepted |
| [0040](0040-security-tools-for-cks-labs.md) | Security tools for CKS labs: Falco, gVisor, AppArmor, kube-bench and Trivy on kubeadm nodes, scanners and signers in the tools image, one shared Trivy database | Accepted |
| [0041](0041-cilium-policy-engines-and-cks-docs.md) | Cilium as a pod network option (`cni: cilium`), Kyverno and Gatekeeper manifests and bom in the tools image, and the CKS exam's docs sites in the docs pane | Accepted |
| [0042](0042-lab-services-image-policy-webhook-and-metadata.md) | Lab services on kubeadm nodes (`lfct-labsvc`): an ImagePolicyWebhook backend and a cloud-style instance metadata endpoint on 169.254.169.254 | Accepted |
| [0043](0043-microvm-nodes-for-kubeadm-labs.md) | MicroVM nodes for kubeadm labs (`vm: true`): QEMU/KVM inside the node container, booting Ubuntu's kernel on a disk made from the kubeadm node image, for AppArmor on any host | Accepted |
| [0044](0044-docker-sysdig-etcd-and-istio-for-cks-labs.md) | Docker Engine (on the node's containerd), Sysdig and the etcd binary on kubeadm nodes, Istio in the tools image, for CKS labs | Accepted |
| [0045](0045-ingress-nginx-registry-host-hardening-latest-version.md) | The NGINX Ingress controller in the tools image, a container registry per lab (`registry:5000`), host hardening targets and ufw on kubeadm nodes, Hubble, and `version: latest` for kubeadm clusters | Accepted |
