# Beads

A [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) plugin that shows a project's
[beads](https://github.com/gastownhall/beads) (`bd`) issues beside the conversation: what is in progress now, and every
issue as a tree. You act on issues there too, set them up in
a project and share them, without a terminal.

![The Beads pane: a question that needs a person, the work under way by epic, and the other epics](docs/screenshot.png)

## Install

```sh
pi-roam plugin install npm:pi-roam-beads
```

If that says `npm isn't available to this Pi`, the Node your Pi Roam runs on comes without npm. Install from GitHub instead:

```sh
pi-roam plugin install git:github.com/ahanin/pi-roam-beads@v0.1.0
```

This stays on 0.1.0. Without `@v0.1.0` it follows the newest commit, released or not.

Or use **Add plugin** on Pi Roam's Plugins page, with `npm:pi-roam-beads` or the `git:` address. Then open the **+** menu beside Chat in a session and pick **Beads**.

It needs:

- Pi Roam 1.10 or newer 1.x.
- `bd` on the session's machine, on the `PATH` Pi Roam runs with. Needs bd 1.4 or newer; developed against 1.4.2.
- Use access to that machine, for each person who opens the pane.

## What it shows

The issues of the folder the conversation works in; a git worktree shows its main checkout's.

**Now**, the page it opens on:

- **Needs you:** gates that wait for a person and issues labelled `human`, with how many issues wait behind each. The pane's
  tab carries the count.
- **Under way:** who works on what, under the epic it belongs to, with the epic's progress, the issue to start next, and what
  was finished or made since yesterday. Work that hasn't changed for two hours says how long it has been quiet.
- **Other streams:** the other open epics with their progress, the last changed first. An epic inside one of these isn't
  repeated.
- **Not in an epic:** issues ready to start that no epic holds.

Behind it:

- **All issues** (the magnifier): every issue as a tree of parents and children, and finding among them (below).
- **An issue**, on a click: its texts and comments, its parents and children, and the open issues blocking it.

Each issue's dot shows its status by color and its progress as a filled sector: the share of closed issues under it,
counting those without children of their own; a closed child counts as one, whatever was under it. `bd` keeps no
percentage, so an issue without children is empty until it is closed, then full.

What is blocked and what is ready to start is `bd`'s own answer, so it covers every relation that blocks, a blocked parent and
other projects' work. Gates show too, saying what they wait for: a person, a time, a pull request, a GitHub run or an issue.
A project's own statuses are drawn by what `bd` counts them as.

**What is read:** the issues that aren't done, those closed in the last day, and the done parents of these, so reading
costs with the active work and not with history. Closed issues are read when asked for, a page of 100 at a time: in the
"Recently closed" and "All, closed too" views, by a search, and around the issue you open. How many children an epic has,
closed ones too, comes from `bd epic status`; under other parents closed children may not be counted, which a `+` says
(`1/2+`).

**More than 125 open issues** show in two steps. At once: the 125 most urgent, up to 50 under way or waiting for a person,
with a note of how many of the open issues are there. Then, a few seconds later, all of them: the server reads the whole
set behind the pane, and again once changes settle (about three seconds without one), for every pane on the database at
once. The order, the tree, the views and the Now page are then those of a read of everything. An edit that `bd` dates
(title, status, a new issue) shows at the next look; a comment, label, relation or deletion of an issue outside the first
125 shows with the read behind it. Past 20,000 open issues the rest isn't read, and the pane says how many it shows.

Where the machine has no `sh` (Windows without one), which issues of the first page are blocked is taken from
`bd blocked`, the list of all that is: right, but its size grows with the blocked issues.

**How current it is:** a pane in sight asks every second whether the database's files changed, which starts no `bd`
command, so a change by you, an agent or a terminal shows within a few seconds. It also looks every 15 seconds while in sight,
each minute while it isn't (for the count on its tab), as it comes back into sight, and at the end of each agent turn: a
database kept by a server has no files to watch and is current that way only. A look is one small `bd` command; the issues are
read again only after a change, on Refresh, and every five minutes. Panes on one database share these reads, and a slow one
is never given up for the next. Your own changes show at once. When what you see is older than a minute, the pane says so.

## Finding

- **Search** looks in ids and titles as you type, and a moment later, from three letters, in descriptions and notes, and
  in closed issues where the view shows them (there an id is found from its start). Each word has to match. Matches come
  100 at a time: while there may be more, the count says "at least" and **Search further** reads on.
- **Views:** open, ready to start, blocked, due (where a project uses due dates), recently closed, and all. **Filters** narrow
  any of them by type, priority, label and assignee; what narrows the list always shows, with one **Clear**.
- **Keep this view** stores what you are looking at under a name, for you, in this project.
- **Order of work:** an issue with more than one step before it shows them on demand, the longest chain marked.
- **Keys**, while the pane has the focus: `/` find, arrows or `J` `K` move, left and right close and open a row of
  the tree, `N` new, `C` comment, `E` edit, `Esc` back. Pi
  Roam's command menu has Show issues, Find an issue and New issue.

**In the chat**, `@` finds issues by id or title. You can also drag an issue from the pane into a message, or use **Copy for the
chat** (under More) and paste. The agent gets how the issue stands, its texts and its latest comments.

## Acting on issues

An issue offers what fits it: answer a question, approve a gate, claim, comment, close, reopen, bring back. **More** holds the
rest: close with a reason, release, put off, assign, priority, dismiss. Questions and gates can be answered on the Now page.

- **Undo** stands on top of the pane until your next action. It restores status, assignee, priority and date. A comment can't
  be taken back, as `bd` keeps them all.
- An action goes through only if the issue is still as you saw it, and Undo only if nobody changed it since, so nothing an
  agent does is written over.
- Closing an issue somebody else works on asks first. What `bd` refuses, such as closing an epic with open issues, stays
  refused, with why.

## Adding and editing

- **New issue** (the plus): a title and Enter; the form stays open for the next one. **Add an issue here** puts it in the
  issue you look at. Type and priority are there if you want them.
- **Edit** the title, the texts, the type, labels, due date, estimate, specification and external reference where they stand.
  What you write is kept until you save it. If somebody changes the same text meanwhile, you see theirs beside yours and
  decide.
- **Relations:** blocked by, blocks, part of, related, found during, and duplicate of or replaced by, which close the issue.
  Find the other issue by words or id.
- **Delete** (under More) takes everything under the issue along. It names what would go and asks, as it can't be undone.

## Setting up and sharing

**Where a folder has no issues yet**, the pane sets them up:

- **Everyone on this project** adds a small `.beads` folder in a git commit, and, if you like, instructions for agents.
  **Just me** leaves git untouched.
- It never installs git hooks, and refuses where its commit would take along files you haven't committed.
- If the project's git remote holds issues already, it gets those instead of starting new ones.
- If a setup was cut off before its commit, the Now page says so and finishes it.

**Sharing** (the cloud button) sends and gets issues through a git repository, with the machine's own git access:

- Before the first send it says who will be able to read the issues; nothing is sent by itself.
- What waits to be sent is counted on your machine after every change. What others sent is known from asking the repository:
  every ten minutes, each minute while the page about sharing is open, and after every sync. The page says when it last
  answered.
- A setup or a sync runs on the server: every open page shows its step, and leaving stops nothing. What it came to waits there
  until somebody puts it away; restarting Pi Roam forgets it.
- After a sync it lists what came in. Where a later change replaced yours (title, description, status or priority), it says so
  and can put yours back; `bd` keeps the later one silently.
- If one side deleted an issue the other changed, the sync stops with nothing lost, and you choose whose version stands, for
  all such issues of that sync.

An admin can turn changes from the pane off in Pi Roam's Settings, under **Beads**.

**Agents under a name of their own:** changes from the pane carry your Pi Roam name. Set `BEADS_ACTOR` in the environment
your agents run in, or `bd` puts your git name on their work.

## Limits

- One issue at a time: several can't be changed at once.
- Texts of more than 50,000 characters are shown cut and can't be edited here.
- A status of your own that counts as done has no closing time in `bd`: such issues come after the closed ones in
  history, and don't count as finished since yesterday.
- At most 200 issues closed since yesterday are counted; the Now page says when there were more.
- Every loaded issue is drawn; very many of them make the pane slow.
- How far an issue is counts a closed child as one, whatever was under it. Under a parent that is no epic, closed children
  are counted only where it has open ones too, and for 20 such parents in a store of more than 125 open issues; `+` says
  where some may be missing.

With more than 125 open issues:

- Until the server has read them all, order, tree and views cover what is read, and counts say "at least".
- While changes keep coming without a pause, what the read behind the pane brings waits for one.
- An issue put off until a time that has passed becomes ready with the next change.
- A look can wait for the read behind it: a change right after another shows later.

## Develop

Needs Node 26.15.1 or newer.

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

The tests against `bd` skip themselves where it isn't installed. The pane's test in a real browser runs when asked:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chromium npm test
```

`package.json` holds `marked-cjk-friendly` at 0.1.3 for development: 0.1.4 makes Pi Roam's Markdown show `*emphasis*` as
typed. Drop the override once a later release fixes it.

To run your checkout, `pi-roam plugin install <its folder>`, and **Apply** on the Plugins page after an edit.

| File | What it does |
| --- | --- |
| `contract.ts` | the issues and the server's methods |
| `server.ts`, `bd.ts`, `parse.ts` | who may read, running `bd`, reading its JSON |
| `acts.ts`, `acting.ts` | what an issue offers, and doing it |
| `editing.ts`, `relations.ts` | making, editing, relating and deleting issues; relations as people read them |
| `sharing.ts`, `git.ts`, `address.ts` | setting up, sharing and syncing: the rules, git, addresses |
| `settings.ts` | the switch that turns changes off |
| `reader.ts`, `signal.ts`, `delta.ts` | the one reader of each database: when to read again, and what a pane is sent |
| `active.ts`, `pages.ts`, `rows.ts` | what a look reads and what follows it, what is read a page at a time, and how rows stand |
| `loaded.ts` | what a pane reads on demand, and the issues kept from it |
| `live.ts`, `live-object.ts` | what runs in a project and how it stands with its remote, told to every page |
| `looker.ts`, `patches.ts` | one look at a time, and your own changes shown before a read has them |
| `long-list.tsx` | a list of any length, with only the rows near what shows in the page |
| `tree.ts`, `now.ts`, `filter.ts`, `order.ts` | the tree, what the Now page shows, finding, and the order of work, with no I/O |
| `views.ts` | the views people keep |
| `mention.ts`, `mention-view.tsx`, `worker.ts`, `brief.ts` | issues in the chat, and what an agent reads of one |
| `web.tsx`, `beads-pane.tsx`, `use-issues.ts` | the pane, and when it reads |
| `now-view.tsx`, `act-view.tsx`, `edit-view.tsx`, `find-view.tsx`, `start-view.tsx`, `sharing-view.tsx` | the Now page, acting, editing, finding, setting up, and sharing |
| `issue-parts.tsx` | an issue's mark and facts, wherever it shows |

## Release

1. Set the version in both `package.json` and `plugin.json`, and add its heading to `CHANGELOG.md`.
2. `npm publish` (it runs the checks and tests first).
3. Tag the commit `v<version>` and push the tag.

## License

[MIT](LICENSE)
