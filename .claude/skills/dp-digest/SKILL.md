---
name: dp-digest
description: "dpcli: what was decided and done (default: today)"
argument-hint: "[--since 2h|1d|YYYY-MM-DD]"
disable-model-invocation: true
allowed-tools: Bash(.dpcli/dpcli *)
---
!`.dpcli/dpcli digest $ARGUMENTS`

Summarize for the user in Russian: decisions, accepted tasks, commits. Only facts from the output.
