# Cerberus viewer: design spec

Status: draft 4, 27 December 2026. This describes the redesign, corrected against how the daemon and server really behave. [`UI_DESIGN_SPEC.md`](UI_DESIGN_SPEC.md) describes the current UI and stays as the baseline.

**Contents:** [1 Purpose](#1-purpose) · [2 Principles](#2-principles) · [3 Structure](#3-structure) · [4 Tokens](#4-tokens) · [5 Components](#5-components) · [6 Screens](#6-screens) · [7 Behaviour](#7-behaviour) · [8 Wording](#8-wording) · [9 Accessibility](#9-accessibility) · [10 Small screens](#10-small-screens) · [11 Data and backend work](#11-data-and-backend-work) · [12 Old problems](#12-how-this-resolves-the-old-problems) · [13 Open questions](#13-open-questions)

![Finished run with a block](screens/01-finished-run.png)

---

## 1. Purpose

Cerberus shows what an AI agent asked for and what the kernel decided. Its main job is to demonstrate that idea to developers who try it themselves.

The first screen of any run must answer, without scrolling at 1440×900:

1. Was anything blocked?
2. Which agent step caused it?
3. Why was it blocked, and what would have been allowed?

### Decisions made

| Topic | Decision |
|---|---|
| Name | Cerberus everywhere: UI, browser tab, README |
| Main job | Demo, used hands-on by developers |
| Identity | Standalone, not tied to a company design system |
| Views | Events and Workflow merge into **Run**. **Policies** stays |
| Layout | Trace: steps down the side, time across |
| Style | "Drafting": light, cool, document-like |
| Logo | "Hound": an angular hound in profile with two heads behind it, set with Archivo Expanded |
| Themes | One light theme. All colours are tokens, so another can follow |
| Demo mode | Live, with saved-run replay as backup |
| AI threat gauge | Replaced by a short written summary |

---

## 2. Principles

1. **Never overstate.** The kernel refused something. That is a fact. "Attack" and "injection" are guesses, so the UI doesn't say them.
2. **Red means one thing:** the kernel blocked something. Errors, crashes and lost connections use amber.
3. **Say it once.** Each number appears in one place in the main view, in a sentence where possible. The run list may repeat a run's block count.
4. **Show the real data.** Every step opens to the fields the event actually carried.
5. **Unknown is a state.** If something hasn't been checked, say so. Never default to "safe", "low" or "live".
6. **No decoration.** No shadows, glows, gradients, glass or emoji. Lines and flat fills do the work. The only gradient allowed is the technique that draws the one-second grid lines.

---

## 3. Structure

```
Cerberus
├── New run            /new
├── Run                /runs/:id
│   └── Replay         /runs/:id/replay
└── Policies           /policies/:id
    └── Edit           /policies/:id/edit
```

Every screen has a URL, so refresh and shared links return to the same place.

**Frame at 1440×900**

| Region | Size |
|---|---|
| Sidebar | 232px, full height |
| Logo band | 97px, top of the sidebar, lined up with the run header |
| Main | Remaining width, no maximum |
| Run header | About 97px |
| Time axis | 36px |
| Trace row | 44px |
| Step name column | 370px |
| Detail panel | Fills the space under the trace |
| Policy list | 320px |

Use 32px side padding in main. The page scrolls as one document. The trace scrolls sideways inside its own box when it is narrower than 940px.

---

## 4. Tokens

### Logo

![Cerberus logo](logo/cerberus-logo-dark.svg)

One hound on watch, with two more heads behind it.

| File | Use |
|---|---|
| [`cerberus-logo-white.svg`](logo/cerberus-logo-white.svg) | Top left of the app, on the dark band |
| [`cerberus-logo-dark.svg`](logo/cerberus-logo-dark.svg) | README, documents and slides with a light background |
| [`cerberus-mark-white.svg`](logo/cerberus-mark-white.svg), [`cerberus-mark-dark.svg`](logo/cerberus-mark-dark.svg) | The hound alone, from 32px up |
| [`favicon.svg`](logo/favicon.svg) | Browser tab. A simpler cut with wider gaps, for anything under 32px |

- **In the app:** 192px wide, 20px from the left edge, centred in the band. It links to the start page.
- **Colour:** `--ink` or white only. Never red, because red means a kernel block.
- **Clear space:** at least half the hound's height on every side outside the app.
- **Lettering:** Archivo at 125% width and weight 650, in capitals. The files contain outlines, so the font doesn't need to ship with the app. Use this lettering only in the logo.
- Don't stretch, rotate, outline or add effects.

### Colour

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--page` | `#ffffff` | Main background | |
| `--panel` | `#f6f8fa` | Detail panel, form footer | |
| `--side` | `#edf1f5` | Sidebar | |
| `--selected` | `#d5dde6` | Selected run or policy | |
| `--line` | `#d6dce3` | Dividers | Decorative |
| `--line-side` | `#cbd3dc` | Dividers in the sidebar | Decorative |
| `--grid` | `#e6ebf0` | One-second lines in the trace | Decorative |
| `--control` | `#7b8693` | Input and button borders, log marks | 3.7 on page |
| `--ink` | `#17202b` | Text, main button, selection outline, logo band, replay bar | 16.4 on page |
| `--muted` | `#55606e` | Secondary text | 6.4 on page, 5.6 on sidebar |

**Meaning colours.** Never use these for decoration.

| Token | Value | Means | Contrast |
|---|---|---|---|
| `--agent` | `#2458b8` | Something the agent did. Also text links and focus rings | 6.6 on page |
| `--agent-wait` | `#c3d3ef` | Time spent waiting on the network after the kernel said yes | Paired with a text label |
| `--allowed` | `#1f7a4d` | Kernel allowed it | 5.3 on page |
| `--blocked` | `#b3261e` | Kernel blocked it (marks) | 5.3 on its row |
| `--blocked-row` | `#fae3e0` | Background of a blocked row | |
| `--blocked-text` | `#7d1812` | Text about a block | 8.5 on its row |
| `--answer` | `#6b46b0` | Agent's answer | 6.7 on page |
| `--warn-mark` | `#9a6300` | Crash mark, invalid field border | 5.0 on page |
| `--warn-row` | `#fcefd2` | Warning banner | |
| `--warn-text` | `#6b4500` | Warning text | 7.4 on its banner |

### Type

- **Source Sans 3** for the interface.
- **Source Code Pro** only for values a machine produced: hosts, paths, tool arguments, process names, log lines, exact timestamps.

Host both fonts with the app, so a demo works without internet.

| Size | Weight | Use |
|---|---|---|
| 36px / 1.15 | 600 | "Start a run" only |
| 25px / 1.25 | 600 | Screen title |
| 20–21px / 1.3 | 600 | Section title |
| 16px / 1.4 | 400, 600 | Everything else |
| 15px | 600 (buttons), 400 (values in policies) | Buttons, policy values |
| 14px | 400 | Time axis, trace notes, column headings, machine values |

Nothing is smaller than 14px. Labels are in sentence case, never all capitals. The logo is the only exception.

### Space, shape and motion

- **Spacing:** 4, 8, 12, 16, 24, 32, 48px. Trace geometry has its own fixed sizes (section 5).
- **Radius:** 3px on controls and selected items. 0 on rows, banners and panels.
- **Borders:** 1px. 2px marks selection or an invalid field.
- **Motion:** only the live trace moves. New rows appear at once, with no fade. There is no looping animation.

---

## 5. Components

### Trace

The core of the product. One row per step, in time order, with time running left to right.

| Part | Spec |
|---|---|
| Row | 44px, 1px bottom divider |
| Agent step | Name in 600 weight, 32px indent. Tool calls show the tool, then its target in mono |
| Kernel step | 60px indent, placed directly under the call that caused it |
| Bar | 16px high, flat, square ends |
| Instant event | 5px wide mark |
| Note | 14px, 18px after the bar. Moves to the left side when it would overflow |
| Grid | A 1px line each second (choose a rounder interval for long runs) |

**The gate.** This is the signature element. It is a vertical line spanning a tool call and its kernel row, at the moment the kernel decided.

| Decision | Line | Request bar |
|---|---|---|
| Allowed | 2px, `--allowed` | Carries on past the line in `--agent-wait` until the reply arrives |
| Blocked | 6px, `--blocked` | Ends at the line |
| Pending | None yet | Grows with the current time |
| Not enforced | None | Grey 5px mark, "Recorded, not enforced" |

The real daemon reports only the decision, not when a check began. Its kernel rows therefore show a 5px mark at the gate. A kernel bar, and the pending state, appear only when a sender also reports `connect_attempt`.

**Long runs.** The kernel reports every file the agent opens, so a real run has hundreds of checks. Allowed checks in a row that match no step fold into one row, such as "142 other checks allowed", which opens in place. Blocks never fold.

**Agent log.** A line starting `Planning:` is named "Planned the work". Any other line is "Logged", and lines in a row share one row. Raw `[USER]`, `[TOOL]`, `[RESULT]` and `[AGENT]` lines are left out, because they already appear as steps.

The difference is carried by thickness, shape, wording and row background as well as colour.

**Selection:** a 2px ink outline inside the row. Its details fill the panel below. When a run finishes, select the first block, or the last step if nothing was blocked.

**Current-time line:** 1px ink during a live run or replay. 1px `--warn-text` at the point where the connection was lost. Notes sit in front of it on a white background.

### Kernel event table

Use this instead of the trace when a run has no agent activity (screen 2). Its columns are Kernel check, Target, Reason, Process and Time.

### Detail panel

Up to three columns, 48px apart:

1. **Facts:** label and value pairs from the event.
2. **What the policy allows:** the relevant rule list and "Open policy".
3. **AI summary, may be wrong:** two sentences at most. If the server has no key, say so.

Leave out any field the event didn't include. Don't show a dash or "unknown".

### Buttons

| Type | Look | Rule |
|---|---|---|
| Main | Ink fill, white text | At most one per screen, in main |
| Standard | White, 1px `--control` border | Everything else, including "New run", so it doesn't compete with the logo band |
| On the replay bar | Clear, white text, 1px `#a9b4c0` border | Replay controls only |

Height is 40px, or 44px for "Run agent". There are no coloured buttons.

### Status, bottom of the sidebar

Two separate lines, because they are different facts:

- **Relay connected / Relay offline**, from the WebSocket.
- **Daemon connected / Daemon offline / Daemon not verified**. Show "not verified" until the backend can really check it (section 11).

---

## 6. Screens

Editable versions are on the "3 Screens" page of the [design canvas](https://claude.ai/artifact/TP1VsVojmQKj1SHYnfvVHQ). It is private until shared.

| # | Screen | When | Notes |
|---|---|---|---|
| 1 | [Finished run](screens/01-finished-run.png) | A run has ended | Title states the outcome: "1 of 2 connections blocked" |
| 2 | [Kernel events only](screens/02-kernel-only.png) | Daemon events with no agent activity | Covers network, file, program and capability checks, all styled the same way |
| 3 | [New run](screens/03-new-run.png) | First visit, or "New run" | A task, a policy test or a recording |
| 4 | [Live run](screens/04-live-run.png) | A run is in progress | Follows the latest step until the user selects one |
| 5 | [Replay](screens/05-replay.png) | Playing a saved run | Dark bar always says "Nothing is running now" |
| 6 | [Relay offline](screens/06-relay-offline.png) | WebSocket is down | Keeps the events already received and offers the recording |
| 7 | [Agent crashed](screens/07-agent-crashed.png) | `crashed` event | Shows the last `stdout` lines |
| 8 | [Policies](screens/08-policies.png) | Policies | List beside full rules |
| 9 | [Edit policy](screens/09-policy-edit.png) | Edit or new policy | In place, with no pop-up |

Not drawn yet, but needed:

| State | Behaviour |
|---|---|
| Launch refused | Stay on New run. Show the server's reason under the button in `--warn-text` |
| Policies loading | Show "Loading policies" in the list. No skeletons |
| Policy API unreachable | Amber banner: "Can't reach the policy service. These are sample policies and can't be saved." |
| No search match | "No policies match 'query'" and a "Clear search" button |
| Nothing blocked | Title: "All 2 connections allowed" |
| No kernel events | Never "All allowed". Title: "The kernel recorded no checks", or "This run was not sandboxed" when the agent was started outside the daemon |
| Audit mode | A request the policy doesn't allow still goes ahead. Mark it "Would be blocked" with a dashed 2px `--blocked` gate and no red row |
| Recorded only | The daemon also sends `audit` for things it never enforces: program starts, UDP sends, IPv6 connections and files whose path it couldn't read. Mark these "Recorded, not enforced", even in enforce mode |

---

## 7. Behaviour

### Linking a kernel event to an agent step

Today the viewer falls back to the nearest tool call within 10 seconds, which can blame the wrong step. Replace that with:

1. Same run, and the tool call's arguments contain the event's host or path: **link it**.
2. Same run, the event's address is in the call's `resolved_ips`, and the port matches: **link it**. The kernel sees only addresses, so real runs rely on this.
3. Otherwise: **don't link it**. Show it as its own row at the time it happened, with the note "No matching step".

Time alone never links. If several calls match, use the latest one that started before the event. If the backend later sends a shared request ID, use that instead.

### Live runs

- Select and follow the newest step. Selecting another step stops following and shows "Follow latest".
- "Pause view" freezes the screen, not the agent. Buffer new events and show the count: "Resume, 12 new".
- When the time passes the right edge, rescale the axis to fit the whole run.

### Saving and replay

- Keep finished runs in the browser (IndexedDB) so refresh doesn't lose them.
- "Save run" downloads a JSON file of the raw events. New run accepts that file.
- Ship one run with the app, so there is always something to show. Until a real run has been recorded, label it "Scripted example", never "Recorded".
- Replay uses the recorded timing. "Previous" and "Next" jump one step at a time and pause playback.
- Replay never starts an agent or changes a policy.

### Policies

- An empty list means different things. Hosts: "None. All connections are blocked". Paths: "None. All files are blocked". Programs: "Any program". Capabilities: "None".
- Paths and programs match by their first characters, so say "Anything starting with these". A host with no port means port 443, so say so.
- Saving changes only the rules that were edited. The rest of the file, including its script, stays as it was.
- When the policy service can't be reached, sample policies can be read but not edited or tested.
- New policies get their number from `GET /api/policies/next-id`. People never type one.
- Check each line when the user leaves a field and again on save. Name the line and suggest a fix.
- Leaving with unsaved changes asks first: "Discard changes to llm-baseline?"
- "Test policy" starts a real agent, says so on the page, and opens the new run.
- **Bindings are removed.** The current form reports success without binding anything. Bring it back only when an endpoint really binds.

---

## 8. Wording

| Today | Cerberus |
|---|---|
| Injection attack blocked by kernel | Blocked: evil.com is not an allowed host |
| Connection refused by kernel | Kernel blocked |
| Connection permitted | Kernel allowed |
| Agent fetched a URL (every tool call) | The tool's real name and target |
| ws connected, Live, Daemon live | Relay connected. Daemon not verified |
| Threat level: low (before any analysis) | AI summary: Not available. The server has no OpenAI key |
| Safe, Injected, Clean, Threats | Removed |
| ENFORCE in red | Enforcing. The kernel blocks anything not allowed below |

Buttons name what happens: "Run agent", "Test policy", "Save changes". Errors say what happened, then what to do.

---

## 9. Accessibility

Target: WCAG 2.2 AA.

- All text meets 4.5:1 and all control borders meet 3:1 (section 4).
- Landmarks: `aside`, labelled `nav` elements and `main`. One `h1` per screen.
- Selected run and policy use `aria-current`. The selected step uses `aria-pressed`.
- Trace steps are real buttons. Up and Down move between them, Enter opens details, and the focus ring is 2px `--agent`.
- Give each step button a full text name, for example: "Kernel blocked 203.0.113.42:80, host is not on the list, at 2.3 seconds". The chart itself can then be hidden from screen readers.
- Announce blocks and lost connections in a polite live region. Don't announce every event.
- Nothing depends on hover.
- With reduced motion on, the live trace updates once a second instead of continuously.

---

## 10. Small screens

Desktop is the main target. Smaller screens must work, but aren't tuned for presenting.

| Width | Behaviour |
|---|---|
| About 800px and up | Sidebar beside main |
| Below that | Sidebar stacks on top. Everything scrolls as one page |
| Any width | The trace scrolls sideways in its own box. Nothing is cut off |

Checked at 390px: the content fits with no sideways page scroll ([phone view](screens/10-phone.png)). **Still to improve:** on a phone the step names fill the screen, so the bars need a sideways swipe, and the stacked sidebar takes about 500px. Collapse the run list into a menu and narrow the name column to 200px when building.

---

## 11. Data and backend work

### Works with today's events

`session_start`, `user_input`, `stdout`, `tool_call`, `tool_result`, `agent_output`, `stopped`, `crashed`, `connect_*`, and the daemon's `net_*`, `file_*`, `exec_*` and `cred_*`.

Treat all kernel events the same way: read the decision from `verdict` when it is there, otherwise from the end of the type name (`_allowed` or `_blocked`; confirm the exact suffixes against the daemon). This fixes the most serious bug in the current UI.

`comm`, `pid`, `reason_code` and `matched_rule` are sent today but never shown. They feed the detail panel.

### Added to the backend for this design

| Addition | Why |
|---|---|
| `agent_id` on every event | Tells runs of the same agent apart, and joins the agent's events to the kernel's |
| `resolved_ips` on `tool_call` | Lets a kernel address be linked to the call that caused it |
| `relay_status` message | Carries whether the daemon is connected, and whether AI summaries are available |
| Policy snapshot in `session_start` | The run header and detail panel name the policy and its rules as they were at launch |
| `POST /api/policies/:id/run` | Replaces `/api/bindings`, and returns the new run's ID or the reason it failed |
| "Run agent" goes through the daemon | It used to start the agent outside the sandbox |

Agents started from the command line have no policy snapshot, so leave the policy name out. Agents started through the orchestrator library send no `resolved_ips`, so their blocks may say "No matching step".

### Sample values in the mockups

These are placeholders, not real data: the process names, pid 4310, the policy linked to the demo run, `example.com:443` as its fourth host, its path and program, "Rule matched: None", and the crash log.

---

## 12. How this resolves the old problems

Numbers refer to section 12 of `UI_DESIGN_SPEC.md`.

| Old problem | Resolution |
|---|---|
| 1 Daemon blocks don't look like blocks | One style for every kernel event |
| 2 "Daemon live" is false | Relay and daemon shown separately |
| 3 "Bind" doesn't bind | Removed |
| 4 Every block is an "injection attack" | Neutral wording |
| 5 Alerts ignore the selected agent | No floating alert. The block sits in its own run |
| 6 Threat reads "low" by default | Gauge removed |
| 7 Unreadable labels | 14px minimum and 4.5:1 minimum |
| 8 Events start 400px down | Trace starts about 97px down |
| 9 Esc breaks the dialog | No dialog |
| 10 Small screens cut off | Everything reflows or scrolls |
| 11 Events can't be opened | Every step opens. Runs export as JSON. Filtering is an open question |
| 12 Newest event hidden | Live view follows the latest step |
| 13–15 Confusing gauges and counts | Removed, replaced by one sentence |
| 16 Three status indicators | Two, each accurate |
| 17 Labels assume web fetching | Real tool names |
| 18 ENFORCE is red | Plain text |
| 19 Blocked call says "Waiting" | "Stopped after 273 ms" |
| 20 Two palettes, 16 text sizes | One token set, seven sizes |
| 21 Stretched timeline | Replaced by the trace |
| 22 Constant motion | Only live data moves |
| 23–28 Smaller items | Placeholders, bindings text, session flow, graph and unused code all go with the old views |

`reactflow` is no longer needed.

---

## 13. Open questions

1. **Name and logo clearance.** Has anyone checked that "Cerberus" is free to use inside the company? It is a common name for security tools. The logo is an original drawing but hasn't been checked against existing trademarks.
