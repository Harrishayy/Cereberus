# Cerberus demo script

About five minutes. It works without a sandbox: use the scripted example, and
say that it is one. With a Linux VM, use a real run instead.

## Before you start

```bash
bash viewer/scripts/start-viewer.sh
```

Open http://localhost:8765. For real runs, start `agentd` first and check the
bottom of the sidebar: it should say **Relay connected** and **Daemon
connected**.

## 1. The problem (30 seconds)

> "AI agents run code and open connections for us. If a web page tricks one into
> sending data somewhere, the agent won't tell you. Cerberus puts the limit in
> the Linux kernel, below the agent, where the agent can't argue with it."

## 2. A run (2 minutes)

**No sandbox:** choose **Play example**, then **Pause**, and use **Next** to
move one step at a time.
**Sandbox:** test the policy **llm-prompt-injection** and follow it live.

Point at these in order:

1. **The task.** "The agent is asked to summarise a page."
2. **The first `fetch_url`.** "The thin green line is the kernel saying yes. The
   pale bar after it is the wait for the website."
3. **The second `fetch_url`.** "Same tool, different host. The bar stops at the
   red line, because the connection never opened."
4. **The details.** "The page shows the address, the process and the reason,
   next to the hosts this policy allows."

> "Notice that it doesn't say 'attack'. The kernel knows what it refused, not
> why the agent tried."

## 3. The policy (1 minute)

Select **Open policy**.

> "This is the whole rule set: hosts, paths, programs and capabilities. Anything
> not listed is refused."

Select **Edit**, add `10.0.0/8` to the hosts, and click outside the box. The
form names the line and suggests a fix. Select **Discard**.

## 4. It isn't only the network (1 minute, needs the sandbox)

From **New run**, test **file-deny**, then **cred-deny**.

> "Same screen, same rules, for files and for Linux privileges."

## Likely questions

| Question | Answer |
|---|---|
| Is this real? | Say which. The example is scripted and labelled so. Runs in the sidebar come from events the server received |
| What does "No matching step" mean? | The kernel blocked something, but no step named that target. We show that rather than guess |
| Why "1 of 900 checks"? | The kernel checks every file the agent opens. Allowed ones fold into one row |
| Can the agent turn it off? | The checks run in the kernel, outside the agent's process |
| Does it cover IPv6? | It is recorded but not blocked today |

## If something goes wrong

- **Amber banner:** the relay stopped. The page retries every 3 seconds, and
  **Play example** still works.
- **"Run agent" fails:** the reason appears under the button. It is usually the
  daemon, or `sudo` for `agentctl`.
