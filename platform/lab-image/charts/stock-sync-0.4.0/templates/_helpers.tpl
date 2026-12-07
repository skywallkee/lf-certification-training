{{- define "stock-sync.labels" -}}
app.kubernetes.io/name: stock-sync
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end }}

{{- define "stock-sync.selector" -}}
app.kubernetes.io/name: stock-sync
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
