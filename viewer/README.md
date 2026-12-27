# Cerberus viewer

The viewer shows what an AI agent asked for, what the Linux kernel decided, and
why. It is the web interface for the [Agent Sandbox Runtime](../README.md).

![A finished run: the kernel blocked one of two connections](docs/dashboard.png)

Each row is a step, and time runs left to right. When the kernel checks a
request, a vertical line crosses the agent's step at the moment of the
decision: thin and green if allowed, thick and red if blocked. Select any row
to see the details.

## Start it

From the repository root:

```bash
bash viewer/scripts/start-viewer.sh
```

Then open **http://localhost:8765**. The script checks for Node 20 or later,
installs dependencies when they have changed, builds the app, and starts one
process that serves the page and the event relay on the same port. Set `PORT`
to use another one.

With no daemon or agent, choose **Play example** on the start page.

For a repeating demo run, or to work on the app with hot reload:

```bash
cd viewer/server && MOCK_EVENTS=1 node server.js   # relay on 8765
cd viewer/viewer-app && npm run dev                # app on 5173
```

## What you can do

| Screen | Use it to |
|---|---|
| New run | Give an agent a task, test a policy, play the example, or open a saved run |
| Run | Follow a run live, or read a finished one. "Save run" downloads its events as JSON |
| Replay | Step through a saved run. It never starts an agent |
| Policies | Read, test, create and edit the manifests in `examples/playground/` |

"Run agent" and "Test policy" start real agents through `agentctl`, so they need
Linux, a running daemon, and permission to run `agentctl` with `sudo`.

The browser keeps the latest 50 runs. The server stores none.

## What it claims, and what it doesn't

- **A block is a fact; an attack is a guess.** The viewer says what the kernel
  refused and never calls it an attack.
- **A kernel check is linked to a step only when they match** by host, path, or
  the addresses the agent looked up. Being close in time is not enough.
  Otherwise the row says "No matching step".
- **"Recorded, not enforced"** marks checks the kernel only logs: program
  starts, UDP sends, IPv6 connections, and files whose path it couldn't read.
- **"Daemon not verified"** means nothing has reported the daemon's state yet.
- **AI summaries** need `OPENAI_API_KEY` on the server, and can be wrong.

The full design, including wording rules, is in
[`docs/ui-spec/CERBERUS_DESIGN_SPEC.md`](docs/ui-spec/CERBERUS_DESIGN_SPEC.md).

## How it fits together

```
 agent (orchestrator)        daemon (Go, eBPF)
         │                          │ ws://127.0.0.1:7443/events
         │                   server/bridge.js
         │                          │
         └──────── WebSocket ───────┘
                       ▼
           server/server.js, port 8765
           relay, REST API and static files
                       ▼
               viewer-app (React)
```

```
viewer/
├── server/
│   ├── server.js         relay, REST API, static files
│   ├── bridge.js         forwards the daemon's events to the relay
│   ├── transform.js      daemon events → viewer events
│   ├── policy_store.js   reads and edits the policy files
│   ├── runner.js         starts agents through agentctl
│   └── analyser.js       optional AI summary
├── viewer-app/src/
│   ├── model/            everything the UI claims, as tested functions
│   ├── data/             relay connection, saved runs, REST calls
│   ├── components/  screens/  styles/
└── scripts/              start script and mock senders
```

## Sending events

Connect to the relay and send `{"role":"sender","name":"my-sender"}` first.
Then send one JSON object per message:

```json
{
  "agent": "demo-agent",
  "agent_id": "agt_1f0c9a",
  "type": "tool_call",
  "ts": 1714000000.123,
  "data": { "tool": "fetch_url", "args": { "url": "https://example.com" }, "resolved_ips": ["93.184.216.34"] }
}
```

`ts` is in seconds. `agent_id` keeps runs apart. If you don't have one, send a
`session_id` that is unique to the run.

| From | Types |
|---|---|
| Agent | `session_start`, `user_input`, `stdout`, `stderr`, `tool_call`, `tool_result`, `agent_output`, `stopped`, `crashed` |
| Kernel | `net_*`, `file_*`, `exec_*`, `cred_*` and `connect_*`, ending in `allowed` or `blocked`. `data.verdict` (`allow`, `deny` or `audit`) takes priority over the name |
| Server | `relay_status`, `security_analysis` |

Include `resolved_ips` on tool calls that use the network. The kernel sees only
addresses, so without them a block on a hostname can't be linked to its step.

Two mock senders show the format. Start both with the same `--session` value to
put their events in one run:

```bash
python3 viewer/scripts/mock_sender.py --once          # needs: pip install websockets
node viewer/scripts/mock_kernel_sender.js --once      # needs Node 22 or later
```

They don't wait for each other, so a kernel check can arrive before the call that
would explain it. The viewer then shows "No matching step".

## REST API

| Request | Does |
|---|---|
| `GET /api/healthz` | Reports whether the daemon is connected and AI summaries are available |
| `GET`, `POST /api/policies` | Lists or creates policies |
| `GET`, `PUT`, `DELETE /api/policies/:id` | Reads, edits or deletes one |
| `POST /api/policies/:id/run` | Starts an agent under a policy. Returns `{ agent_id, name }` |
| `POST /api/llm/run` | Starts the LLM agent with `{ "task": "…" }` |

`POST` and `PUT` need `Content-Type: application/json`, so other websites can't
trigger them from your browser. Saving a policy changes only the rules you
edited; its script and comments stay as they were.

## Tests

```bash
cd viewer/server && npm ci && node --test
cd viewer/viewer-app && npm ci && npm test && npm run lint && npm run build
```

## License

Apache 2.0. See [../LICENSE](../LICENSE).
