#!/bin/bash
# Publishes the Helm charts baked into this image (/opt/charts: packaged charts plus index.yaml) as a chart
# repository inside the lab cluster, for the Helm labs. Run it from a lab's `setup` (in the grader); the learner
# then adds the repository from the workstation:
#   helm repo add larkspur http://k8s:30080
# It serves on NodePort 30080 of every node, with nginx:1.29-alpine (list that image in the lab's `images`).
# Usage: lab-chart-repo [--context <cluster>]
set -euo pipefail
ctx=()
[ "${1:-}" = "--context" ] && ctx=(--context "$2")
k() { kubectl "${ctx[@]}" "$@"; }
[ -s /opt/charts/index.yaml ] || { echo "no charts in /opt/charts: rebuild the lab tools image with Helm (INSTALL_HELM=true)" >&2; exit 1; }

k create namespace chart-mirror --dry-run=client -o yaml | k apply -f - >/dev/null
k -n chart-mirror create configmap charts --from-file=/opt/charts >/dev/null
k apply -f - >/dev/null <<'YAML'
apiVersion: apps/v1
kind: Deployment
metadata: { name: charts, namespace: chart-mirror, labels: { app: charts } }
spec:
  replicas: 1
  selector: { matchLabels: { app: charts } }
  template:
    metadata: { labels: { app: charts } }
    spec:
      containers:
        - name: nginx
          image: nginx:1.29-alpine
          imagePullPolicy: IfNotPresent
          ports: [{ containerPort: 80, name: http }]
          readinessProbe: { httpGet: { path: /index.yaml, port: http }, periodSeconds: 2 }
          volumeMounts: [{ name: charts, mountPath: /usr/share/nginx/html, readOnly: true }]
      volumes: [{ name: charts, configMap: { name: charts } }]
---
apiVersion: v1
kind: Service
metadata: { name: charts, namespace: chart-mirror }
spec:
  type: NodePort
  selector: { app: charts }
  ports: [{ port: 80, targetPort: http, nodePort: 30080, name: http }]
YAML
k -n chart-mirror rollout status deployment/charts --timeout=120s >/dev/null
# The NodePort answers a moment after the pod is ready: wait until the repository is reachable from outside.
host=$(k config view --minify -o jsonpath='{.clusters[0].cluster.server}' | sed -E 's#^https?://([^:/]+).*#\1#')
timeout 60 sh -c "until curl -fs -o /dev/null http://$host:30080/index.yaml; do sleep 1; done"
