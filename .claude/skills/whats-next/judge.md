# Judge open items

Gives each item you were handed one **verdict**: its state, the reason, and the actions to propose to the owner. The section "Rules for every step" in [SKILL.md](SKILL.md) holds here too. Everything is read-only, on GitHub and in this repository. The verdict files are the only thing you write.

`<file>` is the collected file you were given, and `<head>` the commit it names for a pull request.

## 1. Read

`node .claude/skills/whats-next/collect.mjs <file> show <N>` prints the facts about an item, its whole thread in order, and where its verdict goes. Read all of it for every item, and the thread of each issue a pull request closes or mentions. For an issue that is not open: `gh issue view <N> --comments`.

- `turn` only says who wrote or pushed last. You decide whose turn it is.
- A commit counts as the owner's only with their valid signature. Its time is when GitHub first ran checks for it, because the date and the author inside a commit can be made up. The push itself can be later.
- **`INCOMPLETE`:** read what is missing on GitHub.
- **`LAST VERDICT`:** the item was judged before, and the line names what changed since. Start from that verdict, and check again everything the change can touch. After a new commit that includes every finding. Carry over the `real` findings that still hold: most were never posted, so the verdict is the only place that has them.

## 2. The state

Give each item the first state that fits:

1. **Waits on another item:** name that item and the part it waits for. The numbers after `names:` are only mentions. When the wait is over, propose removing `blocked: internal` and telling the person they can start.
2. **Ready to merge:** a pull request that meets every condition below.
3. **Owner's turn:** somebody asked the owner something, did or answered everything the owner asked for (or believes so), or opened an item nobody answered. A decision the owner promised counts too: `reason` holds the question, without a draft.
4. **Contributor's turn:** the owner asked for something that is not done or answered yet.
5. **Free to take:** an issue the owner accepted and nobody said they would build.
6. **Owner's plan:** an issue the owner said they would build.

Compare the owner's last requests with what came after, one by one: done, answered or still open. A push alone does not answer them. These mislead the `turn` line:

- "Done in #N" on an issue: the pull request carries the state, and the issue needs no reply.
- A question that a merged pull request has settled since.
- A comment by a third person: it is the owner's turn only when it gives them something to decide or answer. The author may still owe an answer as well.
- A message of the owner that asks for nothing: the turn stays with whoever builds.
- A push that CodeRabbit is still reviewing, or that it left new findings on: the contributor's turn, because they act on those first. A question that only the owner can answer keeps it the owner's turn.

### Ready to merge

- All checks ran and passed, `Tests on Windows` too, which GitHub does not require. `NONE RAN` on a first pull request can mean that the workflow waits for the owner's approval. A pull request that changes `.github/` can change its own checks, so read that change before trusting them.
- No conflicts, not a draft, and a title that is a Conventional Commit.
- Every request of the owner is done or answered.
- Every CodeRabbit finding is fixed, answered or judged wrong, and CodeRabbit reviewed the latest commit.
- The facts say `owner saw the latest commit: yes`. When that rests on a message, the message says they checked the commit. Otherwise propose a review first, whatever the times say. A short hash is not enough, because another commit can be made to start with it.
- The box "I have reviewed and understand all changes" is ticked.

Say who tried the change in Herdr and on which system. That does not block a merge. Hold the ticked boxes against "How it was tested": a ticked "I tried the change in Herdr myself" beside "hands-on testing is outstanding" is a question for the contributor.

A pull request by Dependabot has no checklist, no CodeRabbit review and its own labels. Read the release notes of what it updates. A higher `go` line in `go.mod` also changes the Go version that `docs/database-explorer.md` and `docs/screenshots/README.md` ask for.

## 3. CodeRabbit findings

These are the open threads in the facts, and the findings that only a CodeRabbit review lists (they have no thread to resolve). Each gets one verdict:

- **asked:** the owner already asked for it, and no commit or answer followed. It needs no check.
- **real:** `why` holds the case that shows the problem.
- **wrong,** or not worth a change: `why` holds the reason.
- **fixed,** or well answered: propose resolving it.

The last three rest on the code at `<head>`, not on what a comment says about it.

The contributor handles a finding first. The facts mark the threads that are `NEW` since their last move: a real or wrong one of these stays in the verdict file only. When the contributor has moved since and left it open, a wrong one gets a reply of one or two sentences in its thread and is proposed for resolving, and a real one that blocks the merge goes into the draft.

When CodeRabbit has not reviewed the latest commit and is not doing so now, propose the comment `@coderabbitai review`, or `@coderabbitai resume` when the facts say `PAUSED`.

## 4. What else to propose

- **A new issue:** search open and closed issues for a duplicate. Draft a first reply that asks for what the issue form wanted and is missing.
- **Labels:** issues get `bug` or `enhancement`, a `blocked:` label that fits, and `help wanted` or `good first issue` when free to take. Use the labels in `gh label list`. Pull requests here only get `blocked: upstream`.
- **A finished issue that is still open:** compare what it asked for with the merged pull requests. Propose closing it, or name the part that is left.
- **Links:** when merging a pull request would finish an issue it does not close, propose adding `Closes #N` to its description.

The main session writes the reminders, because they depend on the day.

## 5. Drafts

The owner comments rarely and leaves contributors room to work. A comment is drafted on the owner's turn only, and only when it is **essential**: the work can't go on without it, and nobody has said it in the thread yet. These are essential:

- the answer or decision somebody asked the owner for
- a problem that blocks the merge and that neither the owner nor CodeRabbit has raised
- the first reply to a new item
- the news that a wait is over, for an issue labeled `blocked: internal`

Everything else stays in the verdict file. `reason` says what is still open. A problem you found yourself goes into `findings` as `real`, and the next review or reminder takes it from there. Ask for an unticked box only when it is the last thing before the merge.

One comment per item, holding everything for it. Drafts go out under the owner's name, so read two or three of their comments and write the same way, but shorter: thanks in one sentence, then each problem as a case with its steps and the result. How to fix it is the contributor's choice. State how each point was checked: "by reading the code", unless it was run.

A merge comes with its commit message. The title is the pull request's title with its number: `fix(git-panel): ... (#147)`. The body is written for this repository's history, like the last merges in `git log origin/main`: what changed and why, then `Closes #N`. GitHub would otherwise join all commit messages of the branch.

## 6. The verdict file

Write one file for each item, with your file tool, where `show` says:

```json
{
  "number": 117,
  "state": "Contributor's turn",
  "reason": "One line: what is still open, and who owes it.",
  "tried": "Who tried it in Herdr, and on which system. Leave it out for an issue.",
  "rests": [118, 100],
  "findings": [{ "thread": "PRRT_...", "verdict": "fixed", "why": "file:line, and what fixed it" }],
  "actions": [{ "kind": "resolve", "target": "PRRT_...", "text": "The reason" }]
}
```

- **The file is kept, and used again for days** until the item changes. So write dates instead of "yesterday" or "3 days ago".
- `rests`: every other item whose closing or merging would change this verdict. The item is judged again when that happens. A forgotten number leaves an old verdict in use.
- `findings`: one for every open thread. For a finding without a thread, and for a problem you found yourself, `thread` holds its file and line.
- `actions`: `kind` is `merge`, `review`, `reply`, `resolve`, `label`, `close` or `edit`. `target` is the item itself (`#117`), or the id of one of its open threads for `resolve` and for a reply in a thread. When another item needs an action, say so in `reason`. `text` is what would be sent: the comment, the label to add or remove, the new description, the commit message with its title on the first line. For `review` and `resolve` it is the reason.
- A security problem that is already on `main` goes into `reason`, never into a draft.

Done when every item you were handed has its file, with one state, a verdict for every open thread that names the code it rests on, and the exact text of every action. Then answer with the item numbers and nothing else, because the main session reads the files.
