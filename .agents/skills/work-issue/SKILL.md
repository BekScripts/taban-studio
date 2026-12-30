---
name: work-issue
description: Start work on a GitHub issue — the next free one, or the one given — the same way every time. Checks it is ready and that its area is free, claims it, sets up its worktree, then posts its plan or builds it. Use when asked to work an issue, take the next issue, start or continue issue #n, or on /work-issue [n] [--dry-run].
---

# Work an issue

The rules are in `AGENTS.md` ("Working an issue") and the commands in
`docs/how-to/work-an-issue.md`. This skill runs them in order. If it and those
disagree, they win: fix the skill.

Arguments: an issue number, and `--dry-run`, both optional. With `--dry-run`,
run steps 1 and 2, say which issue you would take (or why none), and stop:
change no label, post no comment, make no worktree.

## 1. See what is free

```bash
gh issue list --state open --limit 200 --json number,title,labels --jq '
  map(.labels |= map(.name)) | sort_by(.number)
  | map(select(.labels | index("in-progress"))) as $busy
  | .[] | select(.labels | index("ready") or index("in-progress")) | .labels as $l
  | [$busy[] | select(any(.labels[]; startswith("area:") and IN($l[])))] as $clash
  | "#\(.number) \(.title): " + (
      if $l | index("in-progress") then "in progress"
      elif $l | index("blocked") then "blocked"
      elif $clash != [] then "waits for " + ($clash | map("#\(.number)") | join(", "))
      else "free" end)'
```

One line per open issue that is `ready` or `in-progress`, lowest number first:

| Line ends | Means |
| --- | --- |
| `free` | it can be taken |
| `waits for #31` | it shares an `area:` label with #31, which is in progress |
| `blocked` | it waits for an answer |
| `in progress` | someone has it, or a session ended and it waits to be continued |

## 2. Choose

**No number:** take the first `free` line. If there is none, say which issues
are in progress and which `ready` issues wait for each, and stop.

**A number** (`/work-issue 42`): find its line in step 1's output, then read
its labels and the start of its last comment.

```bash
gh issue view 42 --json state,labels,comments --jq '
  "\(.state): \([.labels[].name] | join(", "))",
  "last comment: \((.comments[-1].body // "none") | split("\n") | map(select(. != ""))[:3] | join(" / "))"'
```

- Its step-1 line ends `free`: take it.
- `in progress`: continue it only if its **last comment** is one of these. That
  is how Aziz sends an agent back.
  - A session's end: the **Report** headings of the pull request template, or
    handover notes for the next session (`## Session 1 notes (for session 2)`).
  - The orchestrator's plan approval (`## Plan approved by the orchestrator`),
    with no comment after it.

  Anything else, `Started.` or `Continuing.` included, means another agent has
  it: stop. The `plan-approved` label alone is not enough, because it stays on
  through the whole build.
- `waits for …`, `blocked`, not `OPEN`, or not listed at all (so not `ready`):
  stop, and give that as the reason.

## 3. Claim it and set up

```bash
gh issue edit 42 --add-label in-progress
gh issue comment 42 --body "Started."     # "Continuing." when sent back
```

Always post the comment, even when continuing: it is what makes a later
`/work-issue 42` stop.

Then the worktree:

- **Already in a worktree made for this issue** (for example by VS Code's Agents
  window): run `make setup` there unless it has run (`test -f .env`). If the
  branch is not `<type>/42-short-name`, rename it before the first push:
  `git branch -m feat/42-short-name`. `make worktree` finds an issue's branch
  by that name.
- **Otherwise:** `make worktree ISSUE=42`, and work only in the folder it
  prints last.

## 4. Do the issue

- `needs-plan` (or the text asks for a plan) without `plan-approved`: post the
  plan as a comment and stop. See "Post a plan first" in the how-to.
- Otherwise read it all (`gh issue view 42 --comments`), load the skills the
  work touches, and build. Then `make check`, commit and push (`git-workflow`),
  open the pull request from the template with `Closes #42`, run
  `make signoff`, and finish the report with the hash and the `make check`
  summary. Give Aziz the link, and stop.
