---
name: disk-cleanup
description: Free up disk space on macOS using `sws clean` and `sws docker prune`, then find what else is using space (Docker's VM disk, model caches, app data, stale worktrees, Downloads) and clean it with the user's approval. Use when the user says their disk is full, asks what's using space, wants to free up space or clean caches, temp files, Docker leftovers or build output, or a slowdown is traced to low free disk.
---

The CLI decides what's safe to delete. Don't reimplement it with `find` or `rm`; use judgment only for what it doesn't cover.

## 1. Measure

Run these together. None of them deletes anything.

```bash
sws clean ~ --unused-for 14 --caches --dry-run
sws clean ~ --dry-run
sws docker prune --dry-run
<this skill's directory>/scripts/scan.sh
```

`sws` is a shell function; if it isn't defined, use `~/swiss/bin/dev.js`. `sws docker prune` fails when Docker isn't running. Say so, and don't start Docker without asking.

`scan.sh` prints `disk`, size in KiB and free space, then `path`, size in KiB and path for everything over 500 MiB in the home directory. Pass another minimum in KiB to change that. Parents and children are both listed, so never add them together. Folders macOS blocks, like `~/.Trash` without Full Disk Access, are missing or too small.

## 2. Present

Reply in chat with free space now, then numbered rows, largest first: item, size, command, and what's lost. Then name the biggest things you'd keep and why. Ask which numbers to run.

| Item                                            | Command                                                                              | What's lost                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Repos unused for 14 days, and package caches    | `sws clean ~ --unused-for 14 --caches --yes`                                         | Reinstalled or rebuilt when next needed                                   |
| Every repo                                      | `sws clean ~ --yes`                                                                  | The same, including in repos in use                                       |
| Docker containers, dangling images, build cache | `sws docker prune --yes`                                                             | Data written inside stopped containers                                    |
| All unused Docker images                        | `sws docker prune --all --yes`                                                       | The same, and images are pulled or rebuilt again                          |
| Docker volumes                                  | `docker volume rm <name>` for volumes the user names                                 | Database data, permanently                                                |
| Worktrees                                       | `sws worktree remove <name> --no-checkout --yes`, run in the repo, without `--force` | The directory; the branch is kept                                         |
| Hugging Face models in `~/.cache/huggingface`   | `rm -rf` the `models--*` directory the user names                                    | Downloaded again                                                          |
| npx packages in `~/.npm/_npx`                   | `npm cache npx rm`                                                                   | Downloaded again; running npx tools, like MCP servers, may need a restart |
| An app's folder in `~/Library/Caches`           | `rm -rf <path>`, once the user has quit the app                                      | Rebuilt by the app                                                        |
| Xcode's `DerivedData`                           | `rm -rf ~/Library/Developer/Xcode/DerivedData`                                       | Rebuilt                                                                   |
| Unavailable simulators                          | `xcrun simctl delete unavailable`                                                    | Simulators for removed runtimes                                           |

Give no command for anything else: Downloads, Trash, Documents, `~/Library/Application Support`, iOS backups and unknown folders. Show their size, and list the largest files in Downloads if it's big.

Docker's `Docker.raw` reports its maximum size in `ls`; only `du` shows the space it uses. Never delete it: it holds every image and volume. Prune inside Docker, then measure it again with `du`.

## 3. Clean

- Run only the rows the user picked, one command per call.
- Look inside anything you're about to `rm`, and stop if it holds something the user didn't mention.
- Never use `sudo`, and never quit an app yourself.
- Finish with free space before and after from `df -h ~`, and any failures.
