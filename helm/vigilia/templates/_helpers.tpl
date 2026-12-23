{{- define "vigilia.imageTag" -}}
{{- $tag := required "global.imageTag is required; pass a CI-published sha-<7-char-commit> tag" .Values.global.imageTag -}}
{{- if not (regexMatch "^sha-[0-9a-f]{7}$" $tag) -}}
{{- fail "global.imageTag must use the immutable CI format sha-<7-char-lowercase-commit>" -}}
{{- end -}}
{{- $tag -}}
{{- end -}}

{{- define "vigilia.workloadServiceAccountName" -}}
{{- printf "%s-%s" .root.Release.Name .component | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "vigilia.podSecurityContext" -}}
securityContext:
  runAsNonRoot: true
  runAsUser: {{ .uid }}
  runAsGroup: {{ .gid }}
  seccompProfile:
    type: RuntimeDefault
{{- end -}}

{{- define "vigilia.podSecurityContextWithFsGroup" -}}
securityContext:
  runAsNonRoot: true
  runAsUser: {{ .uid }}
  runAsGroup: {{ .gid }}
  fsGroup: {{ .fsGroup }}
  seccompProfile:
    type: RuntimeDefault
{{- end -}}

{{- define "vigilia.containerSecurityContext" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop:
      - ALL
{{- end -}}
