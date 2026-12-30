---
name: dp-update
description: "dpcli: update to the latest release, what is new"
argument-hint: "[--check] [--pin vN | --unpin]"
disable-model-invocation: true
allowed-tools: Bash(.dpcli/dpcli *)
---
!`.dpcli/dpcli update $ARGUMENTS`

Tell the user in Russian: old → new version, what changed for them, what is left to do (skipped, not committed, not sent) and how. Only facts from the output; fix or commit nothing without asking.
