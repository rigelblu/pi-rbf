---
title: rbf-chat-list, your own chat list in Pi Roam
---

# 🔵⋯ Your chat list in Pi Roam
Your chats stand by where your work on them stands, and they stay where you put them. Nothing moves because an agent wrote something.
- **Five groups:** Doing, Snoozed, Next, Recently Closed, Archived. New chats stand on top until you give them a status. Click a chat's circle to do that
- **Who waits for you** has a number, and 1 has waited longest. A yellow hand asks you something, a yellow triangle stopped on an error
- **Pin** a chat to keep it on top, in your order. Drag it by its six dots, or move it with ⌥↑ and ⌥↓
- **Put a chat to sleep:** *Snoozed* parks it. "until…" beside it asks why, and the chat comes back by itself, also with no window open
- **Put a chat away** from its circle. *Closed* only takes it out of your sight. *Archive* asks first, because what runs in its terminals stops. Its threads go along, and a click in Archived brings all of it back
- **A chat under a chat:** the pencil on a chat starts one under it. A chat your agent starts stands under that agent's chat
- **Where a chat works:** point at its name, and its card says the model, the repo, the worktree, the branch and the folder. You can move it to another worktree or folder right there

## 🟠⋯ Keys
| Key | What it does |
| --- | --- |
| ⌘⇧U | opens the chat that has waited longest |
| ⌥⌘U | marks the chat you're in as read or unread |
| ⌃⌘U | sends the chat you're in to the back of the line |
| ↑ ↓ ↵ | move in the list, and open |
| → ← | unfold and fold |
| ⇧F10 | opens a chat's menu, as a right click does |
| ⌘Z | in the list: undoes your last status, sleep or pin |
| ⌘, | opens global settings, and closes them again, as the gear under the list does |
| ⌘B | hides and shows the list, as always in Roam |
| ⌘I | in a chat: opens the card that says where it works, over your text box, and closes it again. It needs a `rbf-agent-prompt-box` with the button for it |
| W, F | in that card: change the worktree, or the folder |
| ⌘C | in that card: copies the line you're on. A double-click on a value does too |

## 🟠⋯ Where a chat works
- **Worktree and Folder have an arrow.** Press it, pick another one, and the chat moves at once, also while its agent works. The command that runs ends where it began, and the next one runs in the new folder
- **No file goes along.** The menu says what stays behind, like "2 changed files stay in main." Your agent can still open them by their path
- **Helpers your agent started** go along with their next command, unless they were given a folder of their own
- **"on top of main"** means the worktree has no branch of its own. Then it names the nearest branch below it
- **An AGY chat** has no arrows: AGY stays in the folder it started in
- **Your Pi agents take their chat along** when they start changing files in another worktree. For that, every Pi agent gets this in its instructions:
  > This chat has a folder, and the person sees it beside the chat. When you start changing files in another worktree, first move this chat there: `await tools.pi__sessions__session__configure({ location: { folder: "<its full path>" } })`. Your next command then runs there. Don't move it only to read. Before that worktree is removed, move the chat back to the folder it came from, unless the person has moved it since.

  A model may forget it. Then move the chat yourself, or tell the agent
- **The machine** you still change with Roam's own computer icon under the text box

## 🟠⋯ Install
On the Mac where your Pi runs:
1. From the `pi-rbf` folder, run:
   ```bash
   bash roam-plugins/rbf-chat-list/install.sh
   ```
   It copies 27 files to `~/.config/pi/plugins/rbf-chat-list/`. It downloads nothing, and leaves other plugins alone
2. The first time, run this line. Pi Roam doesn't notice a new plugin by itself, and nothing that runs in it stops:
   ```bash
   R="/Applications/Pi Roam.app/Contents/Resources/runtime"; "$R/node/bin/node" "$R/pi-roam/node_modules/@earendil-works/pi-roam/dist/pi-roam.js" apply
   ```
   After an update: Settings → **Plugins** → **Apply**
3. The list on the left starts with "By status"

## 🟠⋯ Good to know
- **The first minute:** chats with no status that were quiet for 3 days go to Recently Closed by themselves. Nothing in them stops. One that still waits for you stays
- **Pins you made in Roam's own list** aren't taken over
- **Projects and documents** aren't in this list. Search (⌘K) finds them
- **On a phone** you still have Roam's own list
- **Anyone you invite to your Pi** has Roam's own list too, and can't see or change yours
- **A new chat is a draft** at the very top until your first message, with a pencil and no circle. Leave it empty and it goes. Leave words in it and it stays, named by them, until you send, empty or delete it. Roam keeps unsent words only in the browser you wrote them in, so a draft shows only there
- **Nothing is ever deleted by itself.** An empty new chat you left is still found by Search, and *New* opens it again, for 12 hours
- **"In the morning" is 9 am** on the Mac where your Pi runs

## 🟠⋯ Take it out
```bash
bash roam-plugins/rbf-chat-list/install.sh --remove
```
Then press **Apply**. Roam's own list is back, and no chat has changed. Your statuses stay in your Pi's store, and are there again when you put the list back in.

## 🟠⋯ When it fails
- **Roam's own list is there** → our list broke, and stepped aside. Load the page again. Still there → Settings → Plugins names the error, and `install.sh --check` says what doesn't match
- **"Your groups aren't there right now."** → the part on the server didn't start, or can't read its table. Quit and open Pi Roam once. The Pi server's log says why. After going back to an older version of this plugin it stays so: put the newer one back in

- **A card has no Repo, Worktree and Branch** → its folder is in no git repository, its machine is off, or git had no answer within 5 seconds. The Pi server's log says why, once for each reason
- **A chat still says `main` while its agent works in a worktree** → the agent forgot to take it along

## 🟠⋯ After Pi Roam updates
Tell an agent "Roam updated, check my chat list". The agent runs these, in this order:
1. `install.sh --check`. It names the new version
2. `test.sh "21 lean"`, before anyone trusts the list. It fails when Roam moved a part we lean on
3. `test.sh`, whole. Only when it passes, change `TESTED_ROAM` in `install.sh` and the line below
4. Something fails → take the list out, then fix it

<!-- Keep in sync with TESTED_ROAM in install.sh. -->
Last tested with Roam 1.12.0 (202612251826).

### 🟣⋯ What it leans on in Roam without a promise
- An agent starts a chat with the tool `pi__sessions__session__make`, which answers `{ session }`
- A chat's id starts with the time it was made (UUIDv7)
- A new chat keeps the name we give it until its first message
- An agent moves its own chat with the tool `pi__sessions__session__configure`, which takes `{ location: { folder } }`
- AGY's model provider is a thing of the kind `rbf.agy.agy`, from our own `rbf-agy`

## 🟠⋯ Work on the plugin
```bash
bash roam-plugins/rbf-chat-list/test.sh rules      # the rules, in under a second, with no Pi Roam
bash roam-plugins/rbf-chat-list/test.sh types      # typecheck against the installed Roam's types
bash roam-plugins/rbf-chat-list/test.sh "7 line"   # the scenarios whose name starts so
bash roam-plugins/rbf-chat-list/test.sh            # every scenario
```
Each runs in a throwaway Pi Roam with made-up chats and stand-in agents, never in yours.
- **Who stands where, who waits, who wakes:** `rules.ts`, and nowhere else. Its tests are the quickest way to try an idea
- **A new fact about a chat** is a column in `store.ts`, a field in `contract.ts` and in `rules.ts`. The table holds his statuses, so a change to it needs a new version, a migration, and a test that opens the old one

The icons are from [Hugeicons](https://hugeicons.com)' free set (MIT, `LICENSE-hugeicons.md`).
