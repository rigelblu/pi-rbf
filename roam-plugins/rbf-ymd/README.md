---
title: rbf-ymd, YMD Markdown viewer in Pi Roam
---

# 🔵⋯ YMD in Pi Roam

This plugin renders `.md`, `.markdown`, `.mdown`, and `.mkd` files opened in Pi Roam's File pane in YMD — colour-coded headings (explicit emoji markers plus level defaults), concealed marker emojis, highlighted status code words in cmux's exact light and dark palette, collapsed YAML frontmatter, and automatic live reload on disk edits without losing your scroll position.

- Opens first on Markdown files in the File pane; Roam's built-in **Rendered** and **Source** stay one click away under **Show as**
- Read-only: never edits files on disk, renders task-list checkboxes as display-only, and shows Markdown pictures as clickable links
- Leaves Pi Roam's shared Markdown documents (`+ New → Document`) and chat answers untouched

## 🟠⋯ Install

1. From the `pi-rbf` folder, run:

   ```bash
   bash roam-plugins/rbf-ymd/install.sh
   ```

   This copies the 5 runtime files (`plugin.json`, `plugin.ts`, `ymd.ts`, `web.tsx`, `web.module.css`) into `~/.config/pi/plugins/ahead-rbf-ymd/` with `0700`/`0600` permissions. The `ahead-` folder prefix sorts before Roam's built-in `files` plugin so `YMD` opens first by default. It downloads nothing and touches no sibling plugins.
2. If Pi Roam is open, open Settings → **Plugins** and press **Apply**. Never quit or restart Pi Roam while active chats are running.
3. Open any `.md` file beside a chat. The footer's **Show as** trigger reads **YMD**.

## 🟠⋯ After Pi Roam updates

```bash
bash roam-plugins/rbf-ymd/install.sh --check
```

It changes nothing. It checks installed files for drift and non-group-writable permissions, refuses with exit `1` if any sibling folder under `~/.config/pi/plugins/*/` carries a duplicate `"name": "rbf.ymd"`, and compares installed `Pi Roam.app` against `TESTED_ROAM`.

<!-- Keep in sync with TESTED_ROAM in roam-plugins/rbf-ymd/install.sh after test.sh passes on a new Roam. -->
Last tested with Roam 1.12.0 (202612251826).

## 🟠⋯ When it fails

- **`.md` file still opens in Roam's built-in `Rendered` viewer instead of `YMD`** → verify the folder is `~/.config/pi/plugins/ahead-rbf-ymd/` (not `rbf-ymd`), verify permissions with `install.sh --check`, check Settings → **Plugins** for load errors, and press **Apply**
- **A specific file needs raw Markdown or Roam's stock renderer** → click `YMD ▾` in the File pane footer and pick **Source** or **Rendered**
- **`install.sh` or `--check` refuses with `DUPLICATE <path>`** → another folder in `~/.config/pi/plugins/` already holds `"name": "rbf.ymd"`; remove that duplicate folder manually before retrying
- **`install.sh` refuses with `is there, but it isn't a valid rbf.ymd install` (including after a prior `--remove` left extra files reported as `LEFT`)** → inspect `~/.config/pi/plugins/ahead-rbf-ymd/`, move or delete any stray files manually, and re-run `install.sh`

## 🟠⋯ Take it out

```bash
bash roam-plugins/rbf-ymd/install.sh --remove
```

Then press **Apply** on Pi Roam's Plugins page. `~/.config/pi/plugins/ahead-rbf-ymd/` is removed cleanly (any user-added files are left untouched and reported as `LEFT`), and every `.md` file reverts immediately to Roam's built-in **Rendered** Markdown viewer.

## 🟠⋯ YMD parity and divergences
| Rule | Pi Roam (`rbf-ymd`) | cmux / Neovim / Zed |
| --- | --- | --- |
| Markers & concealment | 7 circles (`⚫️` FE0F), conceal 1st + space | Same as cmux, Neovim, Zed |
| Plain headings | H1–H6 level colours; explicit markers win | Same as Neovim & Zed (extends cmux) |
| Light heading palette | cmux exact (`#f9a825` H4, `#2da44e` H5) | Same as cmux (Neovim/Zed darker) |
| Non-heading lines | First code span after marker highlighted | Same as cmux (Neovim/Zed tint line) |
| Code inside links | Skipped without advancing, incl. local links | Same as cmux (Roam renders local plain) |
| Table cells | Conceal 1st marker per cell, no highlight | Same as cmux |
| Code & `<kbd>` | Fenced code, inline code, `<kbd>` immune | Same as cmux |
| `==highlight==` | Omitted | Same as cmux (Neovim/Zed support it) |
| YAML frontmatter | Collapsed `<details>`, untouched by YMD | Same as cmux (Neovim/Zed inline) |
| File-size ceiling | `250,000` UTF-8 bytes (plain above) | Same as cmux |

## 🟠⋯ Work on the plugin

```bash
bash roam-plugins/rbf-ymd/test.sh                    # every scenario across Chromium and native macOS WKWebView
bash roam-plugins/rbf-ymd/test.sh "1 default order"  # scenarios whose name starts so
bash roam-plugins/rbf-ymd/test.sh types              # typecheck against installed Pi Roam's types
```

The tests run a throwaway Pi Roam on local Mac disk (`/tmp`, `umask 077`) with `TEST_MODEL_PROVIDER` — zero LLM calls, zero touches to your live Roam, chats, or `~/.config/pi/plugins/`. After tests pass on a new Roam version, update `TESTED_ROAM` in `install.sh` and the tested version line above.
