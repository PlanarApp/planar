---
name: dp-questions
description: "dpcli: answer the open questions of all modules"
argument-hint: "[--module m]"
disable-model-invocation: true
allowed-tools: Bash(.dpcli/dpcli *)
---
!`.dpcli/dpcli questions $ARGUMENTS`

Ask the user these questions as one list in Russian: options and your recommendation for each. Record every answer: `.dpcli/dpcli answer <Qn> "…"` (an option — by its number); the coordinator reads it in its inbox.
