# Content

Everything a learner studies, as data. The web app reads it from Postgres after the ingest job loads it,
so content changes ship without an app release.

## Rules

1. **Public sources only.** Write from the public curriculum, official documentation and original
   scenarios. Never from recalled or shared exam questions: the exams are under NDA ([ADR 0008](../docs/adr/0008-content-from-public-sources-only.md)).
2. **Tag every item with competencies.** Lessons list them in front matter, question banks and lab
   definitions per question or task:

   ```yaml
   competencies:
     - cka/storage/implement-storage-classes-dynamic-volume
   ```

   `pnpm curriculum:validate` fails on a tag that matches no competency. The `coverage_gaps` MCP tool lists
   what is still missing.
3. **Curriculum files mirror their source.** `curriculum/certs/*.yaml` are transcriptions of the official
   curricula, verbatim, typos included. Change them only to follow the source, and update the pinned
   `commit` and `blobSha` when you do ([ADR 0005](../docs/adr/0005-curriculum-as-data.md)).

## Layout

| Path | Contents |
|------|----------|
| `curriculum/certs/<code>.yaml` | Domains, weights and competencies for one certification |
| `curriculum/programs.yaml` | Kubestronaut and Golden Kubestronaut membership, with dates |
| `curriculum/schema/` | Generated JSON Schemas (`pnpm curriculum:schema`); editors use them via the `yaml-language-server` comment |
| `lessons/` | MDX lessons with YAML front matter (each names its `section`), and `<cert>/sections.yaml` section lists |
| `questions/` | Multiple-choice question banks in YAML |
| `labs/` | Lab definitions: a scenario, a seed state, goals with outcome checks, hints and reference solutions |
| `mocks/` | Mock exams: practical ones in the lab format, multiple-choice ones with `format: multiple-choice` |

## Lessons

One MDX file per lesson. The front matter is checked by `pnpm curriculum:validate`:

```mdx
---
id: storage-classes                # unique, lowercase, used in URLs and progress records
section: storage                   # the course section, a key from lessons/<cert>/sections.yaml
title: "Storage classes and dynamic provisioning"
summary: "One or two sentences shown on the competency page and in search."
minutes: 12                        # reading time
competencies:                      # the first one decides which cert the lesson belongs to
  - cka/storage/implement-storage-classes-dynamic-volume
docs:                              # official documentation to read next (https only)
  - title: "Kubernetes docs: Storage Classes"
    url: https://kubernetes.io/docs/concepts/storage/storage-classes/
---

Markdown body. GitHub tables and fenced code blocks work.

<Callout kind="tip" title="On the exam">Short aside: kind is note, tip or warning.</Callout>

<Flow label="From claim to mounted volume" steps={["PVC created", "Provisioner makes a PV", "PV binds", "Pod mounts it"]} />
```

### Lesson pages and course sections

Every lesson has its own page, `/certs/<cert>/lessons/<id>`, numbered by its place in the course ("Lesson 4"). A
cert's sections are declared in `lessons/<cert>/sections.yaml`, in course order, and each lesson names its section in
its own front matter ([ADR 0028](../docs/adr/0028-lessons-name-their-own-section.md)). The cert page shows each
section as a collapsible group ("Section 2: Core Concepts") and numbers lessons across sections in file order:

```yaml
# lessons/cka/sections.yaml: sections only, no lessons
cert: CKA
sections:
  - key: introduction          # unique within the file, lowercase; used as the #section-<key> anchor
    title: Introduction        # the page adds "Section N: "
  - key: core-concepts
    title: Core Concepts
```

```yaml
# lessons/cka/02-about-cka-certification.mdx front matter
id: cka-about-cka-certification
section: introduction          # a key from sections.yaml
```

To add a lesson, name its section in the front matter and number the file after the lesson before it; never edit
`sections.yaml` for a lesson. To insert a lesson between two existing ones without renumbering every later file, add a
letter to the number of the lesson before it: `60a-jobs.mdx` and `60b-cronjobs.mdx` follow `60-...` and come before
`61-...`. Refer to other lessons by title, not by number, since an insert changes the numbers shown after it. To add a section, append it to `sections.yaml` once (it stays hidden until a lesson
names it). `pnpm curriculum:validate` fails when a lesson of that cert names no section or an unknown one, when a
section title starts with "Section", or when a lesson file sits in an earlier section than the file before it
(lessons are numbered in file order). Lessons created in the admin editor that name no section appear under "More
lessons".
Competency pages list the lessons that cover them and link to their pages.

Lessons are trusted content written in this repository and reviewed in pull requests: the app evaluates the
MDX on the server ([ADR 0009](../docs/adr/0009-phase-1-study-app.md)). Only the lesson components below and plain
Markdown are available. Keep imports and expressions out.

### Rich lessons

A lesson should teach more than the documentation does: what the thing is, how and why it works, how to use it,
and the tricks that save time in the exam ([ADR 0023](../docs/adr/0023-rich-lessons-and-lesson-videos.md)). The real
CKA lessons in `lessons/cka/` follow this format; [`lessons/cka/01-course-introduction.mdx`](lessons/cka/01-course-introduction.mdx)
is a good one to copy from. Name a lesson file after its place in the course (`NN-slug.mdx`): lessons are listed in
file order. The sections, in order:

| Section | What goes in it | Components |
|---------|-----------------|------------|
| Why it exists | The problem it solves, in plain words | `<KeyIdea>` with the one sentence to remember |
| What it is | The parts and how they relate | `<Diagram>`, a table for fields or options |
| How it works | What happens underneath, and why it was built that way | `<Diagram>`, `<DeepDive>` for the details |
| Types or variants | When to use which | Table, `<Diagram>`, `<Callout kind="warning">` for traps |
| Using it | Realistic tasks solved step by step | `<Example>` with commands and manifests |
| Tricks | Shortcuts for the terminal and the exam | `<Trick>` |
| Common mistakes | What goes wrong and how to spot it | List |
| Recap | Five lines at most | List |

The components:

```mdx
<KeyIdea>One or two sentences: the idea to remember.</KeyIdea>
<DeepDive title="What happens to each connection">Folded by default: details for the curious.</DeepDive>
<Example title="Expose a Deployment">A task, then the steps and code that solve it.</Example>
<Trick title="Let kubectl write the YAML">A shortcut.</Trick>
<Diagram id="service-routing" />      draws diagrams.service-routing from the front matter
<Callout kind="tip" title="On the exam">Short aside: kind is note, tip or warning.</Callout>
<Flow label="From claim to mounted volume" steps={["PVC created", "Provisioner makes a PV", "Pod mounts it"]} />
```

**Diagrams** are data in the front matter, drawn by the app in the lesson's colours (light and dark), with a text
version for screen readers. Nodes sit on a grid (`col`, `row` from 0, up to 8 by 8); about 18 characters fit a label
and 20 the second line (`sub`). Edges get the id `<from>-<to>` unless they set one.

```yaml
diagrams:
  service-routing:
    title: "How a client reaches the Pods behind a Service"
    caption: "Optional sentence under the diagram."
    nodes:                         # icon: pod, service, deployment, replicaset, node, control-plane, user, container,
                                   # volume, config, secret, ingress, gateway, dns, proxy, policy, database,
                                   # internet, cluster, file, process, generic
      - { id: client, label: "Client Pod", sub: "frontend-7d9", icon: pod, col: 0, row: 1 }
      - { id: svc, label: "Service web", sub: "10.96.0.20:80", icon: service, col: 1, row: 1, tone: primary }
                                   # tone: default, primary, success, warning, muted
    edges:
      - { from: client, to: svc, label: "web:80" }   # also: dashed: true, both: true (arrow at both ends), id
    groups:                        # a dashed box around nodes, labelled top right
      - { id: node-a, label: "Node A", nodes: [svc] }
```

**The lesson video** is an animated, narrated walk through the lesson, built from a script in the front matter.
The app draws it from the same diagrams and data, so it never goes out of date, and the narration is spoken by a
local text-to-speech service (see the README); captions and a transcript come with it. Each scene has a narration
and a visual, and **each sentence of the narration moves the visual one step**:

```yaml
video:
  voice: af_heart                  # af_heart, af_bella, am_michael, am_fenrir, bf_emma, bm_george
  speed: 1                         # 0.7 to 1.3
  scenes:
    - id: what-it-is
      title: "What a Service is"   # shown in the player and its scene list
      narration: >-               # write it to be heard: short sentences, no code read aloud
        Here is a client Pod. It calls the Service by name. The Service forwards to the Pods.
      visual:                      # one of the five kinds below
        kind: diagram              # one of the lesson's diagrams
        diagram: service-routing
        steps:                     # optional: step N reveals and highlights these ids during sentence N;
          - [client]               # anything never named is visible from the start
          - [svc, client-svc]
    # kind: title     heading, subheading
    # kind: points    heading (optional), items: one point appears per sentence (up to 8)
    # kind: code      heading, lang, code, steps: ["3", "5-7"] (lines lit per sentence)
    # kind: terminal  lines: [{ cmd, out }] (one command typed per sentence)
```

`pnpm curriculum:validate` checks that every `<Diagram id>` and video scene names a real diagram, that steps name
real nodes, edges and groups, and that no scene has more steps than sentences. In the admin editor, **Draft from the
lesson** writes a first script from the lesson's sections; rewrite the narration so it sounds spoken.

Write terms as they are spelled (etcd, kubectl, containerd), not as they sound: the narrator's pronunciation lexicon
(`platform/packages/curriculum/src/pronunciation.ts`) turns them into speech, and the captions show the real word. If
the narrator says a term wrong, add it to the lexicon with a test instead of misspelling it in the lesson.

## Questions

A question bank is a YAML file with a list of questions. Each one has:

| Field | Notes |
|-------|-------|
| `id` | Unique across all banks, lowercase |
| `kind` | `single` (exactly one correct option) or `multiple` (two or more) |
| `competencies` | One or more competency ids; the first decides the cert |
| `stem` | Markdown: inline code and fenced code blocks are fine |
| `options` | 2 to 6 options with ids `a` to `f`; mark the right ones with `correct: true` |
| `explanation` | Why the answer is right, shown after answering |
| `source` | `{ title, url }` of the documentation page the question is based on (https) |
| `knownIssue` | Optional. Marks an item as known to be broken: it is never served in quizzes and opens an item in the admin flag queue |
| `lesson` | Optional. The id of the lesson whose end-of-lesson quiz asks this question (a lesson of the same cert) |

### Lesson quizzes

Every lesson can end with a short quiz: the questions whose `lesson` names it. Keep them in one bank per lesson, named
after the lesson file and setting `lesson` once for the whole bank (`questions/cka/04-cluster-architecture.yaml` for
`lessons/cka/04-cluster-architecture.mdx`):

```yaml
lesson: cka-cluster-architecture   # every question below belongs to this lesson's quiz
questions:
  - id: cka-cluster-architecture-q1
    ...
```

Write about five questions per lesson, each answerable from the lesson itself, with the official page it relies on as
`source`. A quiz asks up to ten of them in a new order each time. Answers count like any other: missed questions join
the learner's review queue, and lesson questions are also drawn in practice quizzes and multiple-choice mocks.
`pnpm curriculum:validate` fails when `lesson` names an unknown lesson or a lesson of another cert. In the admin
editor, the question form has a **Lesson quiz** field.

## Labs

One YAML file per lab under `labs/<cert>/`, named after the lesson it follows (`labs/cka/81-ci-bot-rollouts.yaml`).
Adding a lab is adding that one file. A lab boots a fresh cluster (one k3s node unless it asks for more, see
[Clusters and nodes](#clusters-and-nodes)), applies `seed`, runs `setup`, and
gives the learner a terminal and the goals. Checks grade the cluster when the learner asks and once more at the end
([ADR 0031](../docs/adr/0031-lesson-labs-goals-and-outcome-checks.md)).

A lesson lab is short (10 to 20 minutes, 2 to 4 goals) and tied to its lesson. It tells a small story, states
results instead of steps, and is graded on what the cluster does, so every valid solution passes.
[`labs/cka/81-ci-bot-rollouts.yaml`](labs/cka/81-ci-bot-rollouts.yaml) is a good one to copy from.

A course section can end with a **capstone**: one bigger lab (level 3, 30 to 40 minutes, four to six goals) that
mixes the section's lessons in one scenario, closer to an exam task. It uses the same format and needs no extra
field. These conventions make it sit at the end of its section and easy to spot: the file is named after the section's last lesson
(`labs/cka/60-capstone-release-day-for-the-checkout.yaml`), the id is `<cert>-capstone-<section key>`, the title
starts with "Capstone: ", and `lessons` names the section's last lesson first, then the lessons it draws on most.

A troubleshooting lab can break something different in each session: `setup` picks the faults with bash's
`$RANDOM` and notes the picks in the grader's own `/var/lab`, which the learner cannot read
([`labs/cka/305-capstone-on-call-night.yaml`](labs/cka/305-capstone-on-call-night.yaml)). Checks then test only the
outcome, and every solution and wrong answer must work for any pick, because the self-test meets one random pick per
run.

```yaml
id: cka-rbac-ci-bot-rollouts       # unique, lowercase
title: "Let the CI bot roll out the shop"
summary: "Shown in the catalogue and on the lesson page."
lessons: [cka-role-based-access-controls]   # lesson ids: the lab is listed at the end of these lessons,
                                   # and under the first one's course section on the Labs page
competencies: [cka/cluster-architecture-installation-configuration/manage-role-based-access-control]
type: build                        # build | fix (repair the seed state) | investigate (find facts, write them down)
level: 2                           # 1 warm-up, 2 standard, 3 challenge
minutes: 15                        # target time, a soft goal; the session stays open for twice as long (20 at least)
clusters: [c1, c2]                 # optional, 1 to 3 (default: one cluster); each is a kubectl context.
                                   # An entry can also be { name: k8s, type: kubeadm, workers: 2 }, see below
docs: [{ title: "Kubernetes docs: Using RBAC Authorization", url: https://kubernetes.io/docs/reference/access-authn-authz/rbac/ }]
images: [nginx:1.29-alpine]        # loaded into the cluster before the learner starts
scenario: |                        # Markdown: the story, two or three sentences; shown before and during the lab
  Larkspur's release pipeline runs as the service account `deployer` in the namespace `ci`. ...
seed: |                            # Kubernetes manifests: the starting state, applied before the clock starts
  apiVersion: v1
  kind: Namespace
  metadata: { name: shop }
setup: |                           # optional shell, run in the grader with cluster-admin after the seed: for
                                   # what manifests cannot do (wait for a rollout, break something on purpose)
  kubectl -n shop rollout status deployment/storefront --timeout=90s
workstationSetup: |                # optional shell, run once on the workstation as the learner (candidate), in
                                   # their home folder, after setup: the files a task starts from (a Kustomize
                                   # folder, a values file, a broken manifest). Write them with heredocs.
  cat > orders-queue.yaml <<'EOF'
  ...
  EOF
tasks:
  - id: rollouts
    title: Let the pipeline roll out the shop
    cluster: c1                    # required with more than one cluster; its checks run against this cluster
    weight: 100                    # task weights add up to 100
    goal: |                        # Markdown: the result to reach, never the steps
      The service account `deployer` in `ci` must be able to read and update Deployments in `shop`. It must
      not be able to read Secrets anywhere.
    hints:                         # up to three, revealed one at a time and recorded
      - "A nudge: where to look."
      - "The concept, with a pointer to the lesson section."
      - "The approach in words. Never the full answer."
    checks:
      - id: can-roll-out
        description: deployer can read and update Deployments in shop     # shown when it passes
        failMessage: The pipeline cannot yet get and patch Deployments in shop.   # optional, shown when it fails
        script: |                  # passes on exit code 0
          [ "$(kubectl auth can-i patch deployments.apps -n shop --as=system:serviceaccount:ci:deployer)" = yes ]
      - id: no-secrets
        guard: true                # must stay true: earns no points, and while it fails the task scores zero
        description: deployer cannot read Secrets
        script: |
          [ "$(kubectl auth can-i get secrets -n shop --as=system:serviceaccount:ci:deployer)" = no ]
      - id: storefront-ready
        description: Both copies of the storefront are ready
        wait: 60s                  # how long to keep trying for the outcome (default 5 s, up to 120s); the learner
                                   # sees the check as "not true yet" meanwhile, and other tasks are checked
        assert:                    # a Chainsaw assert: a partial object to match
          apiVersion: apps/v1
          kind: Deployment
          metadata: { name: storefront, namespace: shop }
          status: { readyReplicas: 2 }
      - id: answer
        description: The answer file names the class
        runIn: workstation         # grader (default) or workstation; asserts run in the grader
        script: grep -qx local-path /opt/answers/class.txt
solutions:                         # shell, run as the learner on the workstation; shown after the lab ends.
  - title: A Role and a RoleBinding in shop          # Two or more when there are really different ways.
    script: |
      kubectl -n shop create role rollout --verb=get,list,watch,patch,update --resource=deployments.apps
      kubectl -n shop create rolebinding ci-rollout --role=rollout --serviceaccount=ci:deployer
  - title: A reusable ClusterRole, bound only in shop
    script: |
      ...
wrong:                             # tempting wrong answers; each must make the named check fail. Never shown.
  - title: Binding the built-in edit role, which can read Secrets
    fails: no-secrets
    script: |
      kubectl -n shop create rolebinding ci-edit --clusterrole=edit --serviceaccount=ci:deployer
```

A lab with one way to solve it can use `solution: |` in place of `solutions`. Mock exams and older labs write a
task's text as `body` in place of `goal`.

### Checks that accept every valid solution

A check asks "is the goal true now?", never "did you type this?". The grader looks at the cluster, and at a file
only when the goal asked for one.

1. **Test behaviour first.** Ask the cluster the question the goal asks: can this account do that
   (`kubectl auth can-i`), does a request from this pod reach that Service, did the pod land on that node and
   become Ready.
2. **Assert only what the goal named.** A Chainsaw assert lists only the fields the goal fixed; everything else is
   the learner's choice.
3. **Name only what the check must find.** The goal fixes the namespace and the thing acted on. Helper objects
   (Roles, ConfigMaps, policies) may have any name: find them by their effect.
4. **Guard against shortcuts.** For each goal, list the lazy answers (delete the pods, grant cluster-admin, allow
   all traffic) and add a `guard` check for each. A guard must hold on the untouched lab.
5. **Prove it.** Give every really different way as a solution, and the lazy answers as `wrong`. The self-test
   runs each on a cluster of its own: unsolved the lab must not pass, every solution must pass every check, and
   every wrong answer must fail the check it names. For a wrong answer every check waits only about twice as
   long as the first solution needed to pass it (at least 20 s, never more than its `wait`),
   so a wrong answer must fail for good, not merely be slow.

Write fail messages about the gap ("the pipeline can read Secrets"), never about the command that closes it.

Things to know when writing checks:

- A script runs with `set -eo pipefail`, so every line counts. A line that starts with `!` is the exception: bash
  never stops on it. To test that something is **not** allowed, compare the output:
  `[ "$(kubectl auth can-i get secrets ...)" = no ]`.
- A task's checks run in the order written, and a check starts when the one before it has its verdict. Tasks are
  checked side by side: while one task's check waits, the next task's checks are tried. So a check must not count
  on the time another *task* took; give it its own `wait`
  ([ADR 0034](../docs/adr/0034-grading-runs-in-the-background.md)).
- Each check has exactly one of `assert` or `script`. Asserts can use Chainsaw's JMESPath forms, such as
  `(length(spec.containers)): 1`.
- With more than one cluster, the learner switches context per task (`kubectl config use-context c2`), as in the
  exams; the player shows the command above each task, and the reference solutions must switch too (see the
  three-cluster CKA lab in the test fixtures, below).
- The seed and setup run on a cluster that has only just started: a new namespace has no `default` service account
  for a moment, so wait for it before creating bare pods (see the CKNE fixture lab).

- Clusters start without metrics-server, to boot faster. A lab that needs `kubectl top` or autoscaling on CPU lists
  `rancher/mirrored-metrics-server:v0.9.1` in `images`: its cluster then runs the metrics-server that k3s ships.
  Metrics take about a minute to appear, so wait for them in `setup` (`until kubectl top pod ...; do sleep 2; done`).
- Clusters start without an ingress controller too. A lab about Ingress or Gateway API lists
  `rancher/mirrored-library-traefik:3.7.19` in `images`: its cluster then runs the Traefik that k3s ships, set up so
  that the lessons' manifests work as written ([ADR 0032](../docs/adr/0032-traefik-for-ingress-and-gateway-labs.md)).
  It offers the IngressClasses `nginx` (understands the `nginx.ingress.kubernetes.io/` annotations such as
  `rewrite-target`) and `traefik`, and the GatewayClass `traefik` with no Gateway created. The node answers on ports
  80 and 443, so checks and learners reach it with `curl -H 'Host: shop.larkspur.example' http://k8s/`. The lab
  starts once the controller is ready; such a cluster takes about half a minute longer to boot.
- **The NGINX Ingress controller itself** (CKS labs: the exam allows its docs, and its annotations such as
  `nginx.ingress.kubernetes.io/ssl-redirect` are its own) installs from the release manifest in the lab tools image:
  `kubectl apply -f /opt/ingress-nginx/ingress-nginx-v1.15.1.yaml`, on k3s or kubeadm, IngressClass `nginx`. It serves
  HTTP on node port `30880` and HTTPS on `30443` of every node. List `registry.k8s.io/ingress-nginx/controller:v1.15.1`
  and `registry.k8s.io/ingress-nginx/kube-webhook-certgen:v1.6.9` in `images`, and don't list Traefik as well (both
  would claim the class `nginx`). The project retired the controller in March 2026; v1.15.1 is its last release
  ([ADR 0045](../docs/adr/0045-ingress-nginx-registry-host-hardening-latest-version.md)).
- **A container registry**: a lab that lists `registry:3.1.4` in `images` gets an empty registry at `registry:5000`,
  plain HTTP, no login, as a container beside the clusters. Every node of every cluster pulls from it (pods use
  `image: registry:5000/<repo>:<tag>`), pods resolve its name (Kyverno can verify signatures there with
  `credentials: {allowInsecureRegistry: true}`), Docker on a kubeadm node pushes to it, and the grader and the
  workstation reach it with `crane --insecure`, `cosign --allow-http-registry` and `trivy image --insecure`. To fill
  it in `setup`, push an image the lab lists from a kubeadm node:
  `ssh controlplane 'ctr -n k8s.io images tag docker.io/library/busybox:1.37 registry:5000/shop:v1 && ctr -n k8s.io images push --plain-http registry:5000/shop:v1'`,
  or build one with `crane append` ([ADR 0045](../docs/adr/0045-ingress-nginx-registry-host-hardening-latest-version.md)).

- `setup` runs in the grader and cannot reach the learner's files. Put the files a task starts from on the
  workstation with `workstationSetup` ([ADR 0036](../docs/adr/0036-workstation-files-charts-and-operators-for-labs.md)).
  It runs as `candidate` in `/home/candidate` once the terminal is up, so the learner owns what it writes.
- **Testing from inside the cluster** (wget a Service, look up a name) in a check or a setup: use
  `lab-probe -n <namespace> <pod-name> <image> [kubectl run flags] -- <command>`, which prints the command's output and
  exits with its status. Don't use `kubectl run --rm -i` there: since v1.37 it often misses the output of a command
  that finishes before kubectl attaches, and a last line without a newline never reaches the log.
- **Helm labs** have no internet either. `lab-chart-repo` in `setup` publishes the charts baked into the lab tools
  image (`/opt/charts`) as a chart repository on NodePort 30080 of the cluster: the learner runs
  `helm repo add larkspur http://k8s:30080`. List `nginx:1.29-alpine` in `images`, it serves the repository. The
  mirror holds Larkspur's own charts (in [`platform/lab-image/charts`](../platform/lab-image/charts)): `storefront`
  (versions 1.0.0, 1.1.0 and 1.2.0, whose image does not exist) and `stock-sync` (0.4.0 and 0.5.0, whose CRD is a
  template switched by the value `crds.install`, so `--skip-crds` does not leave it out), the upstream
  `metrics-server` chart 3.14.0 and the `cert-manager` chart v1.21.3 (images on quay.io). Add a
  chart there, and its images to the lab's `images`. The grader and the workstation both have Helm 4.
- **Operator labs** install from release manifests baked into the image under `/opt/operators` (today the RabbitMQ
  Cluster Operator 2.19.2, the last release with its image on Docker Hub). The operator and the images it starts go
  in the lab's `images`, like any other; so does `rancher/mirrored-library-busybox:1.38.0` when it claims a
  volume (the local-path provisioner's helper pod runs it).
- **VerticalPodAutoscaler** objects need their CRDs, which no lab cluster has. The lab tools image carries them at
  `/opt/crds/vpa-crds.yaml` (VPA 1.8.1, the API only: no recommender or updater runs). Install them in `setup` with
  `kubectl apply --server-side -f /opt/crds/vpa-crds.yaml` and wait for the CRD to be `Established`.

Before opening a pull request, prove the lab with a real cluster:
`pnpm --filter @lfct/lab-controller selftest <lab-id>`. On a pull request, CI runs the self-test only for the lab
files the pull request changed (the "Labs" workflow). Every lab is tested each night and whenever the lab engine
changes.

### Clusters and nodes

A lab runs on one k3s node unless its `clusters` say otherwise. An entry of `clusters` is a name, or an object:

```yaml
clusters:
  - name: k8s
    type: kubeadm      # k3s (default) or kubeadm
    workers: 2         # 0 to 2 worker nodes
```

| | `k3s` | `kubeadm` |
|---|---|---|
| Use it for | Everything that needs only `kubectl` | Static pods, etcd, certificates, kubelet, node maintenance, upgrades, a root shell |
| Control plane | One k3s process: no control plane pods, no etcd to reach | Static pods in `/etc/kubernetes/manifests`, etcd with its certificates in `/etc/kubernetes/pki` |
| Nodes | `controlplane`, `node01`, `node02` (a cluster without workers keeps the older node name `<cluster>-node`) | `controlplane`, `node01`, `node02` |
| Control plane taint | None: pods also land on `controlplane` | Tainted when the cluster has workers, as on a real cluster |
| Node shell | None | `ssh node01` from the workstation as `candidate`, then `sudo -i` |
| Kubernetes | v1.37 | v1.36, and everything for an upgrade to v1.37 is on the nodes |
| Boots in | About 15 seconds | About 40 seconds |
| Capacity | 1, plus 1 for one or two workers | 2, plus 1 for one or two workers |

In a lab with several clusters, every node name starts with its cluster's name (`blue-controlplane`, `blue-node01`).
Use a kubeadm cluster only where the lab needs it: it takes two to three times the memory of a k3s cluster.

On a kubeadm cluster:

- **`setup` and script checks reach a node as root with `ssh`**, from the grader: `ssh node01 'systemctl stop kubelet'`
  breaks something before the learner starts, and `ssh controlplane 'etcdutl snapshot status /opt/backup.db'` checks a
  file on a node. Solutions and wrong answers run on the workstation as the learner, so they use `sudo`:
  `ssh node01 sudo systemctl start kubelet`.
- **Every node has** `kubeadm`, `kubelet`, `kubectl`, `crictl`, `etcdctl`, `etcdutl`, `systemctl`, `journalctl` and
  `vim`, and for network labs `ip`, `bridge`, `ss`, `iptables`, `ping`, `nc`, `curl` and `openssl`. There is no
  `dig` or `tcpdump`. On `controlplane`, root's `kubectl` uses `/etc/kubernetes/admin.conf`.
- **Upgrades work offline.** The packages are in a local apt repository, one folder per minor version, and
  `/etc/apt/sources.list.d/kubernetes.list` points at the running version's folder
  (`file:/opt/pkgs.k8s.io/core/stable/v1.36/deb/`). The learner changes `v1.36` to `v1.37` in that line, as they
  would change the `pkgs.k8s.io` URL on a real server, and the usual steps follow: `apt-get update`,
  `apt-mark unhold kubeadm`, `apt-get install -y kubeadm=1.37.0-1.1`, `kubeadm upgrade plan`,
  `kubeadm upgrade apply v1.37.0`, drain, the same for `kubelet` and `kubectl`, restart the kubelet, uncordon.
  `apt-cache madison kubeadm` lists the version to install.
- **The lab's `images` are loaded into every node**, as on k3s. A node has no other registry access to count on.
- **Storage and network**: a default StorageClass (`standard`, local path) and the kindnet CNI, which enforces
  NetworkPolicies. There is no ingress controller and no metrics-server.
- **Two more network add-ons** wait in `/opt/cni-manifests` on every node, for labs that install one: Calico
  (`calico-v3.31.3.yaml`, enforces NetworkPolicies, its pool CIDR left commented out as upstream ships it) and
  Flannel (`kube-flannel-v0.28.11.yml`, does not). Their images point at Docker Hub; a lab that uses them lists
  `calico/node`, `calico/cni` and `calico/kube-controllers` `:v3.31.3`, and `flannel/flannel:v0.28.11` and
  `flannel/flannel-cni-plugin:v1.10.0-flannel1`, in `images`, and takes kindnet away in `setup`
  ([`labs/cka/112-a-network-that-keeps-its-rules.yaml`](labs/cka/112-a-network-that-keeps-its-rules.yaml)).

**Labs that build or grow a cluster** use two more fields on a kubeadm cluster:

```yaml
clusters:
  - name: k8s
    type: kubeadm
    workers: 2
    bare: 2             # the last 2 nodes boot with containerd, kubelet and kubeadm, never initialised or joined
    loadBalancer: true  # an HAProxy answers to "k8s" and forwards :6443 to every node whose /readyz answers
```

- **`bare`** counts nodes from the last. They have the kubelet's container settings in `/etc/default/kubelet`, so a
  learner's own `kubeadm init` or `join` works. With every node bare (`workers: 1, bare: 2`) there is no cluster at
  all: no kubeconfig on the workstation or in the grader, so `setup` and checks reach the cluster through a node
  (`ssh controlplane cat /etc/kubernetes/admin.conf > "$KUBECONFIG"`), and `seed` cannot be used. The first node
  then has `/root/kubeadm-config.yaml`, the settings a node in a container needs and nothing else (no pod network,
  no endpoint): the learner adds what the lab asks for and runs `kubeadm init --config`. kubeadm's defaults alone
  give a kube-proxy that cannot start in a container. `kubeadm join` needs `--ignore-preflight-errors=SystemVerification`;
  say so in the scenario. The kindnet manifest is `/kind/manifests/default-cni.yaml` on every node, with
  `{{ .PodSubnet }}` to fill in.
- **`loadBalancer`** takes the cluster's name (`k8s:6443`, the server in every kubeconfig) away from the first node
  and gives it to the load balancer, and the cluster is built with that name as its `controlPlaneEndpoint`. With
  bare nodes, the learner joins them with `--control-plane` to make an HA control plane
  ([`labs/cka/154-three-control-planes-behind-one-address.yaml`](labs/cka/154-three-control-planes-behind-one-address.yaml)).
  The load balancer has no shell; the scenario describes it.

**Labs that need NetworkPolicies enforced** (kindnet, the default pod network, ignores them), Cilium's L7 policies or
its WireGuard encryption give a kubeadm cluster `cni: cilium`. The controller loads Cilium's images into every node
and applies the manifest the node image carries (`/opt/cni-manifests/cilium-v1.20.5.yaml`, rendered from the release
chart with kube-proxy kept and Hubble on, without TLS) once the nodes have joined; the lab lists only its own images.
Cilium's settings live in the ConfigMap `cilium-config` of `kube-system` (`enable-wireguard: "true"`, then restart
the `cilium` DaemonSet), and `cilium-dbg` and `hubble observe` (that node's flows, with their policy verdicts) run in
the agent pods (container `cilium-agent`).
[`cilium.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/cilium.yaml) shows all three.

**Labs that need the node's own kernel**, above all AppArmor (the home server's CentOS kernel has none), give a
kubeadm cluster `vm: true`: each node is a QEMU/KVM microVM inside its container, booting an Ubuntu kernel on a disk
made from the kubeadm node image, so everything else (tools, ssh, `ssh controlplane`, checks) works as on any kubeadm
node ([ADR 0043](../docs/adr/0043-microvm-nodes-for-kubeadm-labs.md)). A node holds 2 GB and boots about 30 s slower,
so use it only where the host's kernel will not do; the host needs `/dev/kvm`.
[`apparmor-vm.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/apparmor-vm.yaml) shows it.

**Labs that need the exam's Kubernetes version** give a kubeadm cluster `version: latest`: every node installs the
newest kubeadm, kubelet and kubectl of its offline package repository before kubeadm runs (v1.37 today, while the
default stays v1.36 so that upgrade labs have a version to upgrade to). Such a cluster cannot be upgraded, and boots
about 15 s slower. A new default comes with Kubernetes v1.38, once kind publishes its node image.
[`hubble-latest.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/hubble-latest.yaml) shows it.

Two fixture labs show both types end to end:
[`two-workers.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cka/two-workers.yaml) and
[`kubeadm-nodes.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cka/kubeadm-nodes.yaml).

### Security tools (CKS labs)

The CKS tools are installed in the images and switched off until a lab uses them
([ADR 0040](../docs/adr/0040-security-tools-for-cks-labs.md)):

| Tool | Where | How a lab uses it |
|---|---|---|
| Falco 0.45 (modern eBPF probe, no kernel module) | every kubeadm node | `systemctl start falco` (unit `falco-modern-bpf`); alerts in `journalctl -u falco-modern-bpf`, rules in `/etc/falco`. It sees the whole host's system calls, so a check names the lab's pod or file. |
| gVisor (`runsc`) | every kubeadm node | containerd has a runtime handler `runsc`: a RuntimeClass with `handler: runsc` runs its pods in gVisor (`dmesg` in the pod shows it). |
| seccomp | every node | `seccompProfile: RuntimeDefault` works anywhere; Localhost profiles go in `/var/lib/kubelet/seccomp/` on the node. |
| AppArmor (`apparmor_parser`) | every kubeadm node | On a container node, only on a host whose kernel has AppArmor (Ubuntu, Debian, GitHub's runners; not CentOS or RHEL), and a profile is loaded into the host's kernel, which all sessions share, so give each lab's profile a name of its own. Labs for every host use `vm: true` nodes, whose kernel is their own and has AppArmor. |
| kube-bench 0.17 | every kubeadm node | `kube-bench run --targets master` on `controlplane`; benchmark files in `/etc/kube-bench/cfg`. |
| Trivy 0.77 | kubeadm nodes, workstation, grader | Reads one shared vulnerability database. On a node, `trivy image --image-src containerd` scans the lab's preloaded images (set `CONTAINERD_NAMESPACE=k8s.io`). |
| bom 0.8, Cilium CLI 0.20 | workstation, grader | `bom generate` writes SPDX SBOMs (bom's docs are on the exam's list); `cilium status` and `cilium encryption status` read a `cni: cilium` cluster. |
| Kyverno 1.20, Gatekeeper 3.24 | workstation, grader | Release manifests in `/opt/policy-engines`; install with `kubectl apply --server-side -f` (Kyverno's CRDs are too big for a client-side apply). Kyverno 1.20 runs only its CEL policy types (`ValidatingPolicy` and the others in `policies.kyverno.io`); a `ClusterPolicy` is refused. List their images in the lab: `ghcr.io/kyverno/{kyverno,kyvernopre,background-controller,cleanup-controller,reports-controller}:v1.20.0` and `openpolicyagent/gatekeeper:v3.24.0`. |
| ImagePolicyWebhook backend (`lfct-labsvc`) | every kubeadm node | `systemctl start lfct-image-policy` on `controlplane`: HTTPS on `localhost:8443/image_policy`, certificate (its own CA) in `/etc/kubernetes/image-policy/webhook.crt`, made on the first start. It reads `/etc/kubernetes/image-policy/rules` on every request: one `deny <regexp>` or `allow <regexp>` per line, matched against each image, first match wins, no match allows. The lab writes the admission configuration and its kubeconfig; the API server needs a hostPath mount for that folder ([ADR 0042](../docs/adr/0042-lab-services-image-policy-webhook-and-metadata.md)). |
| Instance metadata (`lfct-labsvc`) | every kubeadm node | `systemctl start lfct-metadata` on each node: AWS-style `/latest/meta-data/` (with fake IAM credentials under `iam/security-credentials/`) on `169.254.169.254`, in a network namespace of its own, so that Cilium and NetworkPolicies see an outside host. It answers on `169.254.169.10` too, an outside address a lab can leave open. |
| Docker Engine 29 (with buildx) | every kubeadm node | `systemctl start docker` (or first use of `/run/docker.sock`, root and the `docker` group). It runs on the node's containerd in its own namespace (`moby`), so it does not see the cluster's images: load one across with `ctr -n k8s.io images export` and `docker load`. Lab nodes are offline: build `FROM scratch` or from a loaded image. ([ADR 0044](../docs/adr/0044-docker-sysdig-etcd-and-istio-for-cks-labs.md)) |
| Sysdig 0.41 (`sysdig`, `csysdig`) | every kubeadm node | Always with `--modern-bpf` (no kernel module is installed); `sysdig -r` reads a capture back. A capture filtered on a file alone loses the process names: keep the process events (`or evt.type in (execve, clone, ...)`) or capture unfiltered. Its probe does not load on Linux 6.19 or later, so a Sysdig lab sets `vm: true` on its cluster (the node then runs Ubuntu's kernel, whatever the host runs). |
| etcd 3.6 server binary | every kubeadm node | `etcd` next to `etcdctl` and `etcdutl`, for labs that run or inspect the server's flags. |
| Istio 1.32 (`istioctl`) | workstation, grader | Release samples and manifests in `/opt/istio`. `istioctl install --set profile=minimal -y` installs from `docker.io/istio/pilot:1.32.1` and `docker.io/istio/proxyv2:1.32.1`: list both in the lab's images. |
| Host hardening targets | every kubeadm node | vsftpd (FTP), telnet (`inetutils-telnetd` under `inetutils-inetd`) and rpcbind are installed and off: `systemctl enable --now vsftpd.service inetutils-inetd.service rpcbind.socket` in `setup` gives the learner something to find (`ss -ltnp`) and remove (`apt-get purge` works offline). ufw is installed and off, with forwarding allowed so that pods keep working once it is on ([ADR 0045](../docs/adr/0045-ingress-nginx-registry-host-hardening-latest-version.md)). |
| crane | workstation, grader | Copies, lists and inspects images in the lab registry (`crane ls --insecure registry:5000/shop`, `crane digest`), and builds small images with `crane append`. |
| syft, cosign, Kubesec, KubeLinter | workstation, grader | Offline: Kubesec reads the Kubernetes JSON schemas baked into the image. cosign signs without a transparency log with `--use-signing-config=false --tlog-upload=false` and verifies with `--insecure-ignore-tlog=true`. Add `--new-bundle-format=false` when Kyverno must verify the signature: Kyverno 1.20 looks for the classic `sha256-<digest>.sig` tag, which cosign v3 no longer writes by default. |

**Trivy's database** is about 2 GB, so the controller keeps one copy in the Docker volume `lfct-trivy-db` and mounts it
read-only at `/var/lib/trivy` into the workstation, the grader and every kubeadm node of a lab whose text names
Trivy (setup, story, tasks, solutions or wrong answers): no field is needed. The first such lab downloads it (about
150 MB, so that boot takes a minute longer), and it is refreshed when older than `LAB_TRIVY_DB_MAX_AGE_HOURS` (a week
by default; a database that changes less often keeps scan results, and so checks, the same between sessions). The
`trivy` command is a wrapper with these defaults; a check should still ask for an outcome that a newer database
cannot change (a package is gone, a CRITICAL count dropped to zero), never an exact number of findings.

Thirteen fixture labs prove every tool:
[`workstation-tools.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/workstation-tools.yaml),
[`node-tools.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/node-tools.yaml),
[`cilium.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/cilium.yaml),
[`node-services.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/node-services.yaml),
[`apparmor-vm.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/apparmor-vm.yaml),
[`node-engines.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/node-engines.yaml),
[`sysdig-vm.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/sysdig-vm.yaml),
[`istio.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/istio.yaml),
[`policy-engines.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/policy-engines.yaml),
[`ingress-nginx.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/ingress-nginx.yaml),
[`registry.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/registry.yaml),
[`node-hardening.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/node-hardening.yaml) and
[`hubble-latest.yaml`](../platform/packages/curriculum/test/fixtures/sample-content/labs/sample/cks/hubble-latest.yaml).

**The docs pane** serves every site the CKS exam allows besides Kubernetes and Helm: Falco, etcd, Cilium, Istio,
bom (`kubernetes-sigs.github.io`) and the NGINX ingress controller (`kubernetes.github.io`). Link a lab's `docs` to
them as usual. A self-hosted server serves only the sites it has a port for (Kubernetes and Helm); the others open in
a new window there.

### The theme

Lesson labs share one invented company, Larkspur Outfitters, an online shop for outdoor gear. Its teams map to
namespaces that return across labs (`shop`, `payments`, `reports`, `ml`, and `ci` for the release pipeline), so the
learner spends time on the problem and not on a new backstory. Each lab tells its own small incident or request.

## Mock exams

Each cert gets a mock in the format of its real exam: a practical (hands-on) mock for the performance-based certs
(CKA, CKAD, CKS, CKNE, LFCS) and a multiple-choice mock for the others (KCNA, KCSA, CGOA and the like).

### Practical mock exams

Practical (hands-on) mock exams live under `mocks/`, one YAML file per mock, in the lab format above with
three differences, checked by `pnpm curriculum:validate`:

```yaml
id: cka-mock-1
minutes: 120                       # 120 for a full mock, 60 for a half mock (at least 30)
passPercent: 66                    # required: the cert's pass mark
clusters: [c1, c2, c3]
tasks:                             # at least 4; 15 to 20 for a full mock
  - id: rbac
    cluster: c1
    weight: 7
    competency: cka/cluster-architecture-installation-configuration/manage-role-based-access-control  # required: decides the score per domain
    doc: { title: "Using RBAC Authorization", url: "https://kubernetes.io/docs/reference/access-authn-authz/rbac/" }  # optional: linked when the task is missed
    body: ...
    checks: [...]                  # as in labs; no hints in a mock exam
```

Task statements stay hidden until the learner presses Start. In exam mode nothing is graded until Submit or
time up (the terminal freezes first); practice mode adds a Check button per task. Prove a mock exactly like a
lab: `pnpm --filter @lfct/lab-controller selftest <mock-id>`.

Match the real exam's layout: its duration, its pass mark (66% for CKA and CKAD, 67% for CKS) and task weights
that add up per domain to the curriculum's domain weights (a unit test checks this for the CKAD and CKS fixture mocks).

### Mock exam pool tasks

The setup screen (`/mocks/custom/<cert>`) builds a practical mock per attempt from the cert's pool: one YAML file
per task under `mocks/<cert>/tasks/`, starting with `format: task`. A task has the lab task fields plus what the
drawing needs:

```yaml
format: task
id: cka-mt-hpa-for-checkout         # unique, starts with the cert
title: Autoscale the checkout
competency: cka/workloads-scheduling/configure-workload-autoscaling   # decides the domain
difficulty: normal                 # normal (like the exam) or difficult (a bit harder)
points: 4                          # 1-20, its weight in the score
minutes: 4                         # 1-30, its share of the exam time and its per-task timer
cluster: { type: k3s, workers: 0 } # optional; kubeadm or workers for node tasks
exclusive: false                   # true: needs a cluster of its own (breaks or changes nodes)
images: [nginx:1.29-alpine]
setup: |                           # runs on its cluster, as in labs
workstationSetup: |                # optional, as in labs
body: ...
hints: [...]                       # optional, at most 3; shown only when the learner turns hints on
checks: [...]
solution: |                        # or solutions
wrong: [...]
```

Rules:

- Shared tasks run together on one cluster, so use a namespace of your own (`mt-<something>`) and never change
  cluster-wide things another task may look at. A task that does (nodes, the control plane, default classes) is
  `exclusive: true`.
- Write `{{cluster}}` for the cluster's name (also the Ingress/Gateway host the node answers on) and
  `{{controlplane}}`, `{{node01}}`, `{{node02}}` for node names; node placeholders need workers or `exclusive`.
- Workstation checks run as root: write `/home/candidate/...`, not `~/...`, in check scripts.
- Example questions the user shares are ideas only: write original Larkspur-themed tasks.

Prove a task alone like a lab: `pnpm --filter @lfct/lab-controller selftest <task-id>`.

### Multiple-choice mock exams

A multiple-choice mock is a short YAML file under `mocks/` that starts with `format: multiple-choice`. It asks
questions from the cert's question bank (`questions/`), so it has no questions of its own:

```yaml
format: multiple-choice            # required: marks the file as a multiple-choice mock
id: kcna-mock-1
title: KCNA mock exam
summary: Sixty questions in ninety minutes, like the real exam.
cert: KCNA                         # a multiple-choice cert
minutes: 90                        # the exam timer
questionCount: 60                  # questions per attempt
passPercent: 75                    # the cert's pass mark
questions: [kcna-001, kcna-002]    # optional: a fixed list, asked in a new order each time
mock: false
```

Without `questions`, each attempt draws `questionCount` published questions of the cert, split over the domains by
their exam weight and preferring questions the learner has not answered yet. If the bank holds fewer, the attempt
asks what there is and scales the timer to the same pace. There is no feedback until the learner submits (or time
runs out); then each answered question is recorded like a quiz answer, so it counts toward readiness and missed
questions join the review queue. Multiple-choice mocks need no lab, so they have no monthly limit.

## Editing content in the app

Admins can also create and edit lessons, questions, labs and both kinds of mock exam in the app, under **Admin > Content**,
without touching this folder. The editor has a form view and a source view that shows the item in exactly the
file format described above, and it validates with the same schemas as the ingest.

- New items start as **drafts**: learners do not see them in lists, search, quizzes or the lab catalogue until
  an admin publishes them. Admins can open a draft lab or mock exam by its link to try it.
- An item created or edited in the app is stored in the database with `origin = app`. The ingest never
  overwrites or deletes those rows, so the app version wins over a file with the same id. **Revert to file
  version** on an edited item undoes the app edits and hands it back to the ingest.
- Every save is recorded in a history with the item as it was; any earlier version can be restored.
- **Download file** exports the item in its file format and names the path to commit it at, so content
  written in the app can move into this repository.
- Lesson MDX written in the app is held to a safe subset before it is saved or rendered: Markdown plus the lesson
  components above with plain values as props (no imports, `{expressions}` or other tags). Diagrams are edited as
  YAML and the video scene by scene; the Preview tab shows the video and the lesson as learners see them.
- Items that learners have already used cannot be deleted, only unpublished; ingested items cannot be deleted
  in the app (remove the file instead).

## The sample set and the test fixtures

There is no sample content any more: everything under `content/` is real study material. The app used to ship a
mock sample set to exercise its features before real content existed. The sample lessons were removed when the real
CKA lessons arrived, and the sample questions, labs and mock exams (74 questions, 4 labs, 4 practical and 3
multiple-choice mock exams) became **test fixtures** ([ADR 0025](../docs/adr/0025-sample-set-becomes-test-fixtures.md)).

- They live in `platform/packages/curriculum/test/fixtures/sample-content/`, in the same layout as this folder,
  marked `mock: true` and under `sample/` folders. They are good examples of each format, labs and mock exams
  especially.
- Only tests load them: `loadContent(curriculum, { testFixtures: true })`, or `CONTENT_TEST_FIXTURES=true` for
  `pnpm curriculum:ingest` (the browser tests set it). `pnpm curriculum:validate` checks them too, and
  `pnpm --filter @lfct/lab-controller selftest <lab-id>` can still prove the fixture labs.
- To try the quiz, lab and mock exam players locally before real ones exist, ingest with the fixtures:
  `CONTENT_TEST_FIXTURES=true DATABASE_URL=... pnpm curriculum:ingest`. The next ingest without it removes them.

Older databases are cleaned up by the ingest and the setup script: the retired sample items are deleted by id, even
copies edited in the app (`RETIRED_SAMPLE_LESSON_IDS` and `RETIRED_SAMPLE_PREFIX` in
`platform/packages/curriculum/src/db/ingest.ts`), and learner rows on them are cleared
(`platform/apps/web/scripts/retire-sample-content.ts`). Private notes are kept; a note on a missing item is simply
not shown.

## Curriculum status

| Verification | Certs | Meaning |
|--------------|-------|---------|
| `text` | CKA, CKAD, CKS, KCNA, KCSA, PCA, ICA, CBA, OTCA, KCA, CNPA, CNPE, CKNE | CI checks every domain, weight and statement against the PDF text |
| `visual` | CAPA, CCA, CGOA | PDF has no text layer; transcribed from the rendered page. The READMEs in cncf/curriculum list different (equal) weights; the PDFs win |
| `pending` | LFCS | Not in cncf/curriculum, and the Linux Foundation exam page was not reachable when this was written. Domains and weights are from memory and must be checked against that page; competencies still to transcribe |

Source: [cncf/curriculum@f5ab45e](https://github.com/cncf/curriculum/tree/f5ab45e0ed85cb38a23252a71eb05891e513da66) (2026-11-11), CC BY 4.0.
