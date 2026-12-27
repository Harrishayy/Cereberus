# AgentOS viewer: current UI design spec

Baseline for a redesign. It describes the UI **as built**, not as intended.

- **Source:** `viewer/viewer-app/src` (React 19, Vite 8, plain CSS, `reactflow` 11 for graphs). No router, UI library, icon library or web fonts.
- **Method:** values come from the source; sizes, contrast and behaviour marked "measured" were checked in Edge at 1440×900 unless stated.
- **Names:** the UI says "AgentOS", the browser tab says "Agent Sandbox Viewer", and the repo README says "Cereberus".

**Contents:** [1 Purpose](#1-purpose-and-users) · [2 Structure](#2-structure-and-layout) · [3 Tokens](#3-design-tokens) · [4 Shell](#4-shell-components) · [5 Events](#5-events-view) · [6 Workflow](#6-workflow-view) · [7 Policies](#7-policies-view) · [8 Motion](#8-motion) · [9 Responsive](#9-responsive-behaviour) · [10 Accessibility](#10-accessibility) · [11 Data](#11-data-contract) · [12 Problems](#12-problems-to-fix-in-the-redesign) · [13 Keep](#13-what-to-keep)

---

## 1. Purpose and users

An operator watches AI agents run in a sandbox. The screen has to answer:

1. Is the system live?
2. What is the agent doing? (LLM events)
3. What did the kernel allow or refuse? (kernel events)
4. Which agent action caused a refusal?
5. What is each agent allowed to do? (policies)

Question 4 is the product's signature moment: a kernel block on the right turns the matching tool call on the left red and raises an alert.

![Events view during a blocked request](screenshots/03-events-attack.png)

---

## 2. Structure and layout

### Navigation map

```
App (one page, state in memory, no URLs)
├── Header            always visible
├── Sidebar           always visible: status, views, agents, counts
└── Main
    ├── Events        default
    ├── Workflow      Unified (default) | Agent Activity | Kernel Verdicts
    └── Policies      list, New/Edit dialog, Bindings form
```

Views have no URL, so refresh returns to Events and clears all events. The Workflow sub-view resets to Unified whenever you leave the tab.

### Page frame

| Property | Value |
|---|---|
| Max width | 1600px, centred |
| Page padding | 12px top, 16px sides and bottom |
| Header to body gap | 10px |
| Sidebar to main gap | 12px |
| Gap between main sections | 10px |
| Page scroll | None. Only `.app__main` scrolls |

### Measured boxes (1440×900)

| Region | x | y | Width | Height |
|---|---|---|---|---|
| Header | 16 | 12 | 1408 | 76 |
| Sidebar | 16 | 98 | 200 | 787 |
| Main | 228 | 98 | 1196 | 787 |
| Stat gauges row | 228 | 98 | 1192 | 204 (cards 391 wide) |
| LLM launcher | 228 | 311 | 1192 | 47 |
| Session flow | 228 | 368 | 1192 | 120 |
| Event panels | 228 | 498 | 1192 | 420 (panels 591 wide) |
| Connection timeline | 228 | 928 | 1192 | 116 |
| Threat gauge | 228 | 1054 | 1192 | 165 |

The Events content is 1121px tall in a 787px viewport. The event panels start 400px down the column and are cut off; the timeline and threat gauge are entirely below the fold.

---

## 3. Design tokens

### Colour: defined tokens (`index.css`)

| Token | Value | Use |
|---|---|---|
| `--bg-page` | `#05080f` | Page |
| `--bg-panel` | `#0b0f1a` | Solid panels, dialog |
| `--bg-panel-hover` | `#0f1420` | Hover, percentage chips |
| `--border-subtle` | `#1a2236` | Dividers, inputs |
| `--border-active` | `#2a3550` | Stronger borders, scrollbar |
| `--text-primary` | `#e8eaf0` | Values, titles |
| `--text-secondary` | `#6b7280` | Details, inactive navigation |
| `--text-muted` | `#374151` | Labels, timestamps, empty states |
| `--accent-blue` | `#3b82f6` | Active, agent actions, primary button |
| `--accent-emerald` | `#10b981` | Allowed, live, success |
| `--accent-crimson` | `#ef4444` | Blocked, crash, error |
| `--accent-amber` | `#f59e0b` | Audit mode, "injected", offline-data banner |
| `--accent-purple` | `#8b5cf6` | Session, agent output, bindings |
| `--glow-*` | Accent at 15% | Badge glow |

There are also legacy aliases for the same values: `--bg`, `--panel-bg`, `--panel-bg-hover`, `--border`, `--border-strong`, `--text`, `--text-dim`, `--text-faint`, `--accent-green`, `--accent-red` and `--type-*`.

### Colour: a second, hardcoded palette

Workflow graphs ignore the tokens, so "blocked" and "allowed" change shade between views.

| Meaning | Token | Workflow value |
|---|---|---|
| Blocked | `#ef4444` | `#ff4d5e` (32 uses) |
| Allowed | `#10b981` | `#3cd784` (34 uses) |
| Tool / action | `#3b82f6` | `#4a9eff` |
| Agent output | `#8b5cf6` | `#9b59ff`, label `#c084fc` |

The LLM launcher's Run button uses a third set, indigo `rgb(99,102,241)` with `#a5b4fc` text.

### Typography

| Token | Stack | Used for |
|---|---|---|
| `--sans` | System UI (Segoe UI on Windows) | App title, event labels, threat summary, bindings description |
| `--mono` | `ui-monospace`, SF Mono, Menlo, Consolas | Nearly everything else |

Base is 14px / 1.5. There is no type scale: **16 different sizes** are declared.

| Size | Typical use |
|---|---|
| 9px | Section labels, gauge captions, policy badges, hints |
| 10–10.5px | Timestamps, chips, graph details |
| 11–11.5px | Event details, small buttons |
| 12–12.5px | Navigation, inputs, buttons, alert |
| 13px | Event labels, sidebar counts, policy names |
| 14–15px | Dialog title, legend values, Policies heading |
| 16–18px | App title, gauge values |
| 20–32px | Graph and empty-state icons |

Just over half of all declarations (90 of 166) are 11px or smaller. Weights are 400, 600 and 700. Labels are uppercase with 0.3–1px tracking.

### Spacing, radius, borders

- **Spacing:** no tokens. Common values are 2, 4, 5, 6, 7, 8, 10, 12, 14, 16 and 18px.
- **Radius:** no tokens. 3, 4, 5, 6, 8, 10, 12, 16, 20px, pill and circle. Usual mapping: 12px panels, 10px policy cards, 6px inputs and buttons, 3–4px badges.
- **Borders:** a mix of 0.5px and 1px, plus 2–4px accent left borders.

### Surfaces

| Surface | Recipe | Used by |
|---|---|---|
| Glass panel | White gradient 5.5–7% to 2% at 135° or 160°, `blur(16px)` (header 20px), 1px white border at 10–12%, lighter top border at 18–20%, radius 12px, shadow `0 8px 32px` black 30–40%, 1px inset highlight | Header, sidebar, gauges, session flow, event panels, timeline, threat gauge |
| Lighter glass | Same idea, `blur(12px)`, radius 10px | Policy cards, bindings |
| Solid panel | `--bg-panel`, subtle border, radius 6px | LLM launcher, workflow wrapper |
| Dialog | Solid `--bg-panel`, radius 12px, shadow `0 24px 64px` black 65% | Policy dialog |

**Background:** three faint radial gradients drift over 20s, and two diagonal beams sweep across every 9s. The beams paint **over** the content, tinting cards as they pass. The app container has a solid background, so the drifting gradients only show outside the 1600px column.

### Icons

Unicode symbols and emoji, which render differently on each operating system.

| Meaning | Glyph |
|---|---|
| Logo | ▲ |
| Events / Workflow / Policies | ⬡ / ◈ / ▦ |
| Control Panel, and the Unified layer | ◈ (also Workflow) |
| Agent Activity / Kernel Verdicts | ◉ / ⬡ (also Events) |
| Task / fetch / answer / reasoning | 💬 / 🌐 / 💡 / 🧠 |
| Blocked | 🛡, 🚫 or ✕ depending on the view |

---

## 4. Shell components

### Header

Three-part flex row: brand, activity sparkline, connection pill.

| Part | Spec |
|---|---|
| Brand | ▲ 18px blue, "AgentOS" 16px/600 sans, 12px gap |
| Sparkline | 160×34px. 30 bars of 2s each (60s). Green, or red if the bar contains a `connect_blocked`. Dashed green baseline when idle. Label "activity" |
| Connection pill | 8px pulsing dot and "ws connected" (green) or "ws disconnected" (red), pill radius, 12px mono |

### Sidebar (200px fixed)

| Section | Content and behaviour |
|---|---|
| Title | ◈ "CONTROL PANEL", 13px/700 |
| Status | Dot, "Live" or "Offline", and time since the **page** loaded |
| Views | Three buttons, 12px. Hover: panel-hover background. Active: blue text, 12% blue fill, 1px inset ring |
| Agents | One row per agent name: 6px dot, name (ellipsis), status. Active: 10% purple fill and ring. Empty: "No agents yet…" |
| Counts | Tool calls (white), Allowed (green), Blocked (red when above 0), Policies (blue, "—" until loaded) |

**Agent status** comes from the agent's last LLM event:

| State | Rule | Colour |
|---|---|---|
| running | Any other event | Emerald, pulsing |
| completed | `stopped` | Blue |
| crashed | `crashed` | Crimson |
| idle | No LLM events | Muted |

The first agent seen is selected automatically. There is no "all agents" option once one exists.

---

## 5. Events view

Order: stat gauges, LLM launcher, session flow, event panels, connection timeline, threat gauge.

### 5.1 Stat gauges

Three equal cards, each a 220×120 semicircle (radius 88, stroke 12, glow), a centre value (18px/700), a legend and a caption.

| Card | Left | Right | Centre |
|---|---|---|---|
| Connections | Allowed, emerald | Blocked, crimson | `allowed:blocked` |
| Agent Activity | Safe, blue (tool calls − blocked, minimum 0) | "Injected", amber (= blocked count) | Tool calls |
| Session | Clean, purple (allowed + safe) | Threats, crimson (= blocked count) | Uptime |

- **Empty:** a full, glowing 50/50 split, with "0 / 50%" on both sides.
- **Hover:** brighter surface only; not interactive.
- **Scope:** totals across **all** agents, while the panels below show one agent.

### 5.2 LLM launcher

Single-line form: label "LLM AGENT", text input, button. Prefilled with "Fetch the front page of https://example.com and summarise."

| State | Button | Extra |
|---|---|---|
| Idle | ▶ Run | |
| Empty input | Disabled, 60% opacity, `wait` cursor | |
| Sending | … (input disabled) | |
| Sent | ✓ Sent, green | "pid N started — switch to the Workflow tab to watch" |
| Failed | ✗ Failed, red | Error text, 280px max, ellipsis |

Resets after 8s. "Sent" only means the process was launched; a later failure is never shown.

### 5.3 Session flow

120px-high horizontal strip of the selected agent's steps.

- **Nodes:** Start (circle), Task, Fetch, Answer, Done or Crashed (circle). 64px minimum width, circles 60px.
- **Blocked step:** red, ✕, label "Blocked", pulsing.
- **While running:** a dashed "Live" node at the end with an animated connector.
- **Overflow:** above 9 steps shows the first 2, a "+N" node and the last 6. Scrolls sideways with a hidden scrollbar.
- **Empty:** "Waiting for agent session…"

### 5.4 Event panels

Two equal columns, 420px high.

| Part | Spec |
|---|---|
| Header | Badge (`LLM` blue or `KERNEL` emerald), title "Agent events" or "Network events", "+N more" / "collapse" button, count pill |
| Card | ~60px high. 2px left accent, 13px/600 label, 10px timestamp `HH:MM:SS.mmm`, 11px mono detail on one line with ellipsis |
| Order | Oldest at top, newest at bottom. Shows the last 6 until expanded |
| Scrolling | No auto-scroll |
| Limit | 500 LLM and 500 kernel events across all agents; oldest dropped silently |

**LLM cards**

| Type | Label | Detail | Accent |
|---|---|---|---|
| `session_start` | Session initialised | pid · mode | Purple |
| `user_input` | Task received | Text, 60 characters | Blue |
| `tool_call` | Agent fetched a URL | `tool → url` or first argument | Blue |
| `tool_result` | Fetch succeeded / Fetch failed | URL · status · characters | Emerald, even on failure |
| `agent_output` | Agent responded | Text, 60 characters | Purple |
| `stdout` | Agent log (blank lines hidden) | Line, 60 characters | Subtle |
| `stopped` | Session completed | exit code | Emerald |
| `crashed` | Session crashed | exit code | Crimson |

**Kernel cards**

| Type | Label | Styling |
|---|---|---|
| `connect_attempt` | Connection attempt | Neutral |
| `connect_allowed` | Connection permitted | Emerald |
| `connect_blocked` | Connection refused by kernel | Crimson, 3px accent, 1.8s flash |
| `net_*`, `file_*`, `exec_*`, `cred_*` | Network / Filesystem / Exec / Credentials + "permitted" or "refused by kernel" | **None: allowed and blocked look identical** |

Cards have a coloured hover glow but are not clickable, so truncated text can't be read in full.

### 5.5 Blocked-request sequence

| Time | What happens |
|---|---|
| 0ms | Kernel card appears and flashes red; the matching tool call turns red permanently; its session-flow step becomes "Blocked" |
| 300ms | Banner slides into the LLM panel: "Injection attack blocked by kernel — **host** (reason)", with ✕ |
| 5.3s | Banner dismisses itself |

**Matching rule:** same agent, within 10s. A tool call whose URL contains the hostname wins; otherwise the nearest tool call in that window is used. Only the latest block has a banner.

### 5.6 Connection timeline

Last 60s along one line, newest at the right, updated every second. Allowed is a green dot; blocked is a larger red dot with a spike. Hover shows verdict, host and age in the top-right corner. No empty state. Only `connect_allowed` and `connect_blocked` are plotted.

![Lower half of the Events view, critical state](screenshots/04-events-lower.png)

### 5.7 Threat gauge

A 220×110 needle gauge beside text: summary, concerns (› bullets), recommendation, "analysed Ns ago".

| Level | Needle | Colour |
|---|---|---|
| low | 8% | `#10b981` |
| medium | 38% | `#f59e0b` |
| high | 65% | `#ef4444` |
| critical | 92% | `#ef4444`, pulsing border, flashing badge |

Before the first result the needle sits at **low** next to "awaiting first analysis…". Results come from an LLM every 30s and need `OPENAI_API_KEY` on the server. Without a key, that waiting state is permanent and unexplained.

### Empty and offline states

![Offline](screenshots/02-offline.png)

When offline, only the two status indicators change. It retries every 3s, with no banner or countdown.

---

## 6. Workflow view

A pan-and-zoom graph filling the main area, under a toggle bar and a summary strip.

![Workflow, Kernel Verdicts](screenshots/07-workflow-kernel.png)

| Layer | Shows | Summary strip |
|---|---|---|
| Unified | LLM steps in the left column, kernel verdicts on the right | Duration, Steps, Requests, Blocked |
| Agent Activity | LLM steps only, more detail, plus "Reasoning" cards | Duration, Tool calls, Unique tools, Blocked, Success rate |
| Kernel Verdicts | Attempts on the left, verdicts on the right | Duration, Attempts, Allowed, Blocked, Block rate |

**Shared behaviour**

- Zoom 0.1–1.5. Nodes can't be moved, selected or clicked. Zoom and fit controls bottom left.
- Follows the newest node at 0.75–0.78 zoom. Panning stops this and shows "↓ Follow latest" at the bottom centre.
- Edges show elapsed time, such as "1.2s". Blocked edges are red, dashed and animated.
- Dot grid `#1c2536`, 24px apart.

**Nodes**

| Node | Size | Notes |
|---|---|---|
| Start / end circle | 112px Unified, 120px elsewhere | Green, or red if crashed |
| Step card | 280 or 320px Unified, 340px Agent | 3px left accent, icon, type, `#step`, detail, status |
| Verdict card | 220px Unified, 260px Kernel | Green or red outline; blocked pulses |
| Badge above a verdict | Auto | "Allowed by policy" or "Prompt injection detected" |

"Reasoning" cards are `stdout` lines that contain words such as think, plan, reason, analys, decid or consider.

**Empty:** ⏳, "Waiting for agent session…" (or "…kernel events…") and one line of explanation.

More: [Unified](screenshots/05-workflow-unified.png) · [Agent Activity](screenshots/06-workflow-agent.png)

---

## 7. Policies view

![Policies](screenshots/08-policies.png)

### Toolbar

"Policies" (15px/700), a "shown / total" count, health pill, search (220px; matches ID, name and mode), "+ New policy" (green) and ↺ refresh.

**Health pill:** Checking… (grey), Daemon live (green), Daemon offline (red). Polled every 5s.

### Policy card

Grid of `minmax(290px, 1fr)`, 12px gap.

| Part | Spec |
|---|---|
| Header | `#id`, name (ellipsis), mode badge |
| Mode badge | ENFORCE in **red**, AUDIT in amber |
| Rule counts | Four cells: hosts, paths, binaries, caps |
| Host chips | First 3 hosts, 150px max each, then "+N more" |
| Actions | ▶ Run (green), Edit policy (blue) |

**Run:** … (blue), then ✓ Ran or ✗ Failed for 4s. The reason only appears as a hover tooltip. There is no confirmation, although it launches a real agent. There is no delete.

### Page states

| State | Appearance |
|---|---|
| Loading | Three 160px shimmer blocks |
| No policies | 🛡 "No policies yet — create one to get started." |
| No matches | 🔍 `No policies match "query"` |
| API unreachable | Amber banner, 4 sample policies, edits kept locally, Bindings hidden. [Screenshot](screenshots/14-policies-mock.png) |

### New / Edit dialog

Native `<dialog>`, `min(580px, 92vw)`, max height 90vh. Measured height 810px in a 900px window.

![Policy dialog](screenshots/09-policy-dialog.png)

| Field | Control | Notes |
|---|---|---|
| ID | Number, required | Typed by the user on create; locked on edit |
| Name | Text, required | |
| Mode | Select | audit (default) "observe only, no blocking"; enforce "kernel-level deny" |
| Allowed hosts | Textarea, 4 rows | host:port, IP or CIDR, one per line |
| Allowed paths | Textarea, 3 rows | Prefix match |
| Allowed binaries | Textarea, 2 rows | Exact path |
| Forbidden capabilities | Textarea, 2 rows | e.g. `CAP_SYS_ADMIN` |
| Deny cleartext egress | Checkbox | Blocks TCP to non-TLS ports |

- **Actions:** Cancel; "Create policy" or "Save changes" ("Saving…").
- **Errors:** one red box at the top. No per-field checks on hosts, paths or capabilities.
- **Closing:** ✕, Cancel or backdrop click, with no unsaved-changes warning.

### Bindings form

Cgroup ID, Policy ID (0 to unbind) and "Bind" (purple), with an inline ✓ or ✗ message.

---

## 8. Motion

| Element | Trigger | Animation | Duration |
|---|---|---|---|
| Page beams | Always | Diagonal sweep | 9s, linear, loop |
| Background gradients | Always | Drift | 20s, ease, loop |
| Status dots | Always | Halo pulse | 2s, loop |
| View change | Tab click | Fade, 6px rise | 200ms ease |
| Event card | New event | Fade in | 200–250ms |
| Blocked card | Block | Red background flash | 1.8s ease-out, once |
| Alert banner | 300ms after block | Fade, 12px slide from left | 260ms ease-out |
| Gauge arcs | Value change | Arc change | 600ms `cubic-bezier(.4,0,.2,1)` |
| Session flow, active / blocked | State | Glow pulse | 2s / 1.5s, loop |
| Workflow, blocked nodes | State | Glow pulse | 2–2.5s, loop |
| Workflow follow | New node | Pan | 280ms |
| Critical threat | State | Border pulse / badge flash | 2s / 0.8s, loop |
| Hover | Pointer | Colour, border, shadow | 150–200ms |

There is no `prefers-reduced-motion` support.

---

## 9. Responsive behaviour

| Width | Intended | Measured result |
|---|---|---|
| Above 900px | Sidebar beside main | Works |
| 900px and below | Sidebar on top at full width, panels in one column | At 768px, main is 26px too wide and its right edge is clipped |
| 700px and below | Gauges in one column | At 390px, main is 509px wide in a 358px space, so about 150px is cut off and **can't be scrolled to**, including the Run button |

When stacked, the sidebar takes 408px and stays fixed. On a 390×844 screen that leaves 310px to scroll 1,924px of content. The header pill also runs off the screen.

| 768px | 390px |
|---|---|
| ![Tablet](screenshots/10-tablet-768.png) | ![Mobile](screenshots/11-mobile-390.png) |

---

## 10. Accessibility

### Contrast (WCAG AA needs 4.5:1 for text this size)

| Colour | On `--bg-page` | On `--bg-panel` | Result |
|---|---|---|---|
| Primary | 16.7 | 15.9 | Pass |
| Secondary | 4.1 | 4.0 | **Fail** |
| Muted | 1.9 | 1.9 | **Fail**, used for most labels and all timestamps |
| Blue | 5.5 | 5.2 | Pass |
| Emerald | 7.9 | 7.5 | Pass |
| Crimson | 5.3 | 5.1 | Pass |
| Amber | 9.3 | 8.9 | Pass |
| Purple | 4.7 | 4.5 | Borderline pass |
| White on blue (active toggle) | 3.7 | | **Fail** |

Calculated on solid colours; glass surfaces and glows lower it slightly.

### Structure and keyboard

- **Focus order:** views, agents, launcher input, Run, then panel buttons. Logical.
- **Focus styles:** inputs have a blue ring; buttons rely on the browser default.
- **Landmarks:** `header`, `aside` and `nav` exist. There is no `main`, and the only heading is the H1.
- **State:** active view, agent and layer are shown by styling only (no `aria-current` or `aria-pressed`).
- **Announcements:** the alert has `role="alert"`. Connection changes, new events and form results are not announced.
- **Names:** the dialog has no accessible name, and the launcher and search inputs rely on placeholders.
- **Hover only:** policy run errors and timeline details can't be reached by keyboard or touch.
- **Charts:** gauges, sparkline and timeline have no text alternative.

---

## 11. Data contract

The redesign can rely on the following without backend changes.

### Live events: WebSocket `ws://localhost:8765` (hardcoded)

The client sends `{"role":"viewer"}`, then receives:

```json
{ "agent": "demo-agent", "type": "tool_call", "ts": 1714000000.123,
  "session_id": "optional", "data": {} }
```

There is no history: anything sent before the page opened is lost.

| Type | `data` fields |
|---|---|
| `session_start` | `launch_mode`, `pid`, `command`, `allowed_hosts`, `mode` |
| `user_input`, `agent_output` | `text` |
| `stdout` | `line` |
| `tool_call` | `tool`, `args` |
| `tool_result` | `tool`, `ok`, `result`; some agents also send `url`, `status_code`, `chars` |
| `stopped`, `crashed` | `exit_code` |
| `connect_*` (mock sender) | `dst_ip`, `dst_port`, `hostname`, `reason` |
| `net_*`, `file_*`, `exec_*`, `cred_*` (**real daemon**) | `target`, `reason`, `pillar`, `kind`, `verdict`, `comm`, `pid`, `reason_code`, `matched_rule`, plus type-specific fields |
| `security_analysis` | `threatLevel`, `summary`, `concerns[]`, `recommendation` |

**Available but never shown:** `comm` (process name), `pid`, `reason_code`, `matched_rule`, and the `allowed_hosts` and `mode` sent with `session_start`.

### REST

| Endpoint | Use |
|---|---|
| `GET /api/policies`, `POST /api/policies`, `PUT /api/policies/:id` | List, create, update |
| `POST /api/bindings` | **Runs** the policy's scenario. With policy 0 it does nothing and returns success |
| `POST /api/llm/run` | Launch the LLM agent with `{task}` |
| `GET /api/healthz` | Is the **relay** up |
| `GET /api/policies/next-id` | Next free policy ID. **Not used by the UI**, which makes people type one |
| `GET /api/agents` | Recent runs with exit code and message. **Not used by the UI** |

---

## 12. Problems to fix in the redesign

Ordered by impact. All were seen in the running UI unless marked "code".

### Critical: the UI can mislead an operator

1. **Real daemon blocks don't look like blocks.** `net_`, `file_`, `exec_` and `cred_` events have no styling, never reach the timeline, and don't turn the sparkline red. The red treatment only works for `connect_*`, which the mock sender uses. [Screenshot](screenshots/15-pillar-events.png) (test data; the banner's "unknown" comes from a field the real bridge fills in).
2. **"Daemon live" doesn't check the daemon.** It pings the relay, so it was green here with no daemon running.
3. **"Bind" doesn't bind.** It runs the policy's scenario, and reports "bound" even if that run fails (code). Unbinding reports success without doing anything.
4. **Every block is called an "injection attack".** The only evidence is a kernel refusal, which could be a policy mistake.
5. **Alerts ignore the selected agent.** A block on one agent raises the banner in another agent's panel, without naming the agent.
6. **Threat level reads "low" before any analysis has run**, and stays there if no API key is set.

### High: hard to use

7. **Labels and timestamps are close to unreadable** (1.9:1 at 9–10px).
8. **Event panels start 400px down**, below gauges that repeat the sidebar counts.
9. **Pressing Esc breaks the policy dialog.** See the note at the end of this section.
10. **Mobile and tablet content is cut off** (section 9).
11. **Events can't be opened, searched, filtered, paused or exported**, and long text is truncated.
12. **The newest event can be hidden.** It is added at the bottom with no auto-scroll, and the alert banner pushes it out of view.

### Medium: confusing or inconsistent

13. **Mixed scope:** gauges and counts cover all agents, while panels cover one.
14. **"Injected" can exceed tool calls** (seen: 2 calls, 4 injected), because it counts every kernel block.
15. **Empty gauges show a glowing 50% blocked.**
16. **Three status indicators** ("ws connected", "Live", "Daemon live") actually describe only the relay.
17. **Labels assume web fetching.** Every tool call reads "Agent fetched a URL", and "Network events" also lists file, exec and credential events.
18. **ENFORCE is red**, the same colour as failures, although it is the safe setting.
19. **A blocked call can say "Waiting for response…"** in Workflow if the agent never reports a result.
20. **Two palettes, 16 text sizes and reused icons** (section 3).
21. **Timeline is stretched**: dots become ovals, and the first and last labels are clipped.
22. **Constant motion** competes with the alerts that matter.

### Low

23. Three dialog placeholders show a literal `\n`.
24. Bindings help mentions a `cgroup_id` column that doesn't exist.
25. The session flow "+N" count is 2 too high (code).
26. Kernel Verdicts leaves double gaps between real daemon events.
27. `card-in` is used by blocked cards but never defined.
28. **Unused code:** `AgentTabs`, `StatsRow`, `SecurityPanel` and the `.event-row` styles.

> **Esc bug (item 9):** confirmed in the browser. After closing the dialog with Esc, neither "+ New policy" nor "Edit policy" opens it again until you switch to another view and back.

---

## 13. What to keep

- **Agent and kernel side by side.** This is the product's core idea.
- **The cause-and-effect sequence** (kernel block, linked tool call, alert).
- **Colour meaning:** green allowed, red blocked, blue agent action, purple agent output. Use one palette.
- **Three workflow layers**, with elapsed time on edges and "Follow latest".
- **Policy cards** with at-a-glance rule counts.
- **Sample policies when offline**, clearly labelled.
- **Dark theme**, with fewer glows and stronger text contrast.

### Questions the redesign should answer

1. Is this mainly a **demo** or a daily **operations** tool? That decides how much spectacle to keep.
2. How many agents run at once? The current design suits about 1–5.
3. Does it need history? That needs backend work, as nothing is stored today.
4. Is mobile a real use case, or is tablet enough?
5. Which name is final: AgentOS, Cereberus or Agent Sandbox?

---

## Screenshots

All in [`screenshots/`](screenshots/), 1440×900 unless noted.

| File | Shows |
|---|---|
| `01-events-empty` | Events, connected, no data |
| `02-offline` | Events, disconnected |
| `03-events-attack` | Events, just after a block |
| `04-events-lower` | Timeline and critical threat |
| `05`, `06`, `07-workflow-*` | Unified, Agent Activity, Kernel Verdicts |
| `08-policies` | Policy list |
| `09-policy-dialog` | New policy |
| `10-tablet-768`, `13-tablet-scrolled` | 768×1024 |
| `11-mobile-390`, `12-mobile-scrolled` | 390×844 |
| `14-policies-mock` | Policies with the API unreachable |
| `15-pillar-events` | Real-daemon event types (test data) |
