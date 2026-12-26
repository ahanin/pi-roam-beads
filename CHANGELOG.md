# Changelog

## [Unreleased]

### Added

- **Start** saves a new issue or an edit and starts work on it. It also replaces **Claim** on existing issues.

### Changed

- Changes made anywhere show within a few seconds, not at the next look. On a local database, watching for them starts no
  `bd` command.
- Large histories: only open issues and those closed in the last day are read. Closed issues are read when asked for, a
  page at a time, so old ones are still found. No more limit of 5,000 issues.
- Progress counts a closed child as one, whatever was under it, and marks with `+` where closed children may be missing.
- Long lists stay quick: only the rows near what shows are in the page. The browser's own search in the page finds only
  those; the pane's search finds every issue.
- Back returns the focus to the issue it was opened from. In the tree the left and right arrows close and open a row.

### Fixed

- Matches in descriptions and notes follow changes of the issues.
- An open issue, its relations and loaded history follow every change, old closed issues included, and what failed to load
  is asked for again.

## [0.2.0]

### Added

- A setup or a sync shows its step on every open page, goes on when you leave, and keeps its result until it is put away.
- How things stand with the repository says when it last answered; changes to send are counted after every change.
- Your own changes show at once.
- Finishing a setup that was cut off before its git commit.

### Fixed

- "Up to date" was shown while changes waited to be sent, and after a sync that failed.
- Leaving the page about sharing during a sync lost its result, a replaced change or a conflict included.
- On a slow machine the pane could stop updating: each look gave up the one before it.
- The count on the tab stood still while the pane was out of sight.

## [0.1.0]

### Added

- The Beads pane: a Now page (what needs you, the work under way by epic, the other epics), the tree of all issues, and an
  issue's details.
- Each issue's dot fills by how much of the work under it is closed.
- Blocked and ready as `bd` says, for every relation that blocks; gates, with what they wait for; a project's own statuses.
- Acting on issues: answer, approve, dismiss, claim, release, comment, close, reopen, put off, assign and prioritize, with Undo.
- Finding: search in texts too, views, filters, kept views, the order of work, keys, and commands.
- Issues in the chat: mentioned with `@`, dragged or pasted.
- Adding issues, editing their fields, labels and relations in place, and deleting them.
- An issue's comments.
- Setting up issues in a project, or getting those its remote holds, without a terminal.
- Sharing through a git repository: connect, sync, what came in, replaced changes put back, conflicts settled.
- A setting that turns changes from the pane off.
- One shared reader per database, which reads the issues again only after a change.
