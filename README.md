# n8n-nodes-claude-code

An [n8n](https://n8n.io) community node that runs the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) and returns its output as workflow data.

Use it to give any n8n workflow a fully autonomous coding agent — implement tickets, write scripts, refactor files, generate tests, review code, or perform any task you'd normally type into Claude Code.

---

## Prerequisites

1. **n8n** — self-hosted instance (v1.0+)
2. **Claude Code CLI** — installed and authenticated on the machine running n8n
   ```bash
   npm install -g @anthropic-ai/claude-code
   claude login
   ```
3. The `claude` binary must be in the `PATH` of the user running n8n. Verify with:
   ```bash
   claude --version
   ```

---

## Installation

### Via n8n UI (recommended)

1. Open your n8n instance
2. Go to **Settings → Community Nodes**
3. Click **Install**
4. Enter the package name: `n8n-nodes-claude-code`
5. Click **Install** and restart n8n when prompted

### Manual (npm)

```bash
cd ~/.n8n/nodes
npm install n8n-nodes-claude-code
# restart n8n
```

### From GitHub (latest)

```bash
cd ~/.n8n/nodes
npm install github:MichaelSpeen/n8n-nodes-claude-code
# restart n8n
```

---

## Parameters

### Core

| Parameter | Type | Default | Description |
|---|---|---|---|
| **Prompt** | String | — | The task to send to Claude Code |
| **Working Directory** | String | *(n8n process dir)* | Directory Claude Code runs in — set this to your repo root |
| **Timeout (seconds)** | Number | `300` | Kill the process after N seconds. `0` = no timeout. |
| **Include Stderr** | Boolean | `false` | Attach stderr to the output (useful for debugging) |

### Optional flags

Each flag has a toggle. The input is only shown when its toggle is on.

| Toggle | Flag | Description |
|---|---|---|
| **Override Model** | `--model` | Pick a specific model: `sonnet`, `opus`, `haiku`, or a full model ID like `claude-sonnet-4-6` |
| **Set Effort Level** | `--effort` | Control reasoning depth: `low` · `medium` · `high` · `xhigh` · `max` |
| **Cap API Spend** | `--max-budget-usd` | Hard USD ceiling — Claude Code stops if this limit is reached |
| **JSON Output Mode** | `--output-format json` | Return structured output. Adds `costUsd`, `durationMs`, `numTurns`, `sessionId` to the result. |
| **Enforce JSON Schema** | `--json-schema` | Validate and shape output against a JSON Schema. Automatically enables JSON output mode. `output` is returned as a parsed object. |
| **Add System Instructions** | `--append-system-prompt` | Append extra instructions to the default system prompt |
| **Restrict Allowed Tools** | `--allowedTools` | Comma-separated whitelist of tools Claude may use (e.g. `Bash,Read,Edit`) |
| **Block Specific Tools** | `--disallowedTools` | Comma-separated blacklist of tools Claude may not use |
| **Add Extra Directories** | `--add-dir` | Space-separated paths to grant Claude access beyond the working directory |
| **Enable Fallback Model** | `--fallback-model` | Automatically switch to this model if the primary is overloaded |

### Output fields

| Field | Description |
|---|---|
| `output` | Response from Claude Code. A string by default; a parsed object when JSON Schema is enabled. |
| `exitCode` | Process exit code (`0` = success) |
| `prompt` | The prompt that was sent |
| `costUsd` | API cost in USD *(JSON output mode only)* |
| `durationMs` | Total wall-clock time in ms *(JSON output mode only)* |
| `numTurns` | Number of conversation turns *(JSON output mode only)* |
| `sessionId` | Claude Code session ID *(JSON output mode only)* |
| `stderr` | Stderr output *(only when Include Stderr is enabled)* |

---

## Example — Implement a Jira Ticket

This workflow triggers when a Jira ticket is moved to **In Progress**, passes the ticket to Claude Code, and posts the result back as a comment.

### Workflow overview

```
Jira Trigger → Code (build prompt) → Claude Code → Jira (post comment)
```

### Step 1 — Jira Trigger node

- **Event:** Issue updated
- **Filter:** `status = "In Progress"`

### Step 2 — Code node (build the prompt)

```javascript
const ticket = $input.first().json;

return [{
  json: {
    prompt: `You are working in the repository at /home/user/my-repo.

Implement the following Jira ticket. Write the code, create or modify the
necessary files, and run the tests.

Ticket: ${ticket.key}
Summary: ${ticket.fields.summary}
Description:
${ticket.fields.description}

When done, output a short summary of what you changed.`,
    ticketKey: ticket.key,
  }
}];
```

### Step 3 — Claude Code node

| Parameter | Value |
|---|---|
| Prompt | `{{ $json.prompt }}` |
| Working Directory | `/home/user/my-repo` |
| Timeout (seconds) | `600` |
| Override Model → Model | `opus` |
| Set Effort Level → Effort | `high` |
| Cap API Spend → Max Budget | `2.00` |
| JSON Output Mode | ✓ *(enables cost tracking)* |

### Step 4 — Jira node (post comment)

- **Operation:** Add comment
- **Issue Key:** `{{ $('Code').item.json.ticketKey }}`
- **Comment:**
  ```
  🤖 Claude Code implemented this ticket:

  {{ $json.output }}

  Cost: ${{ $json.costUsd }} · {{ $json.durationMs }}ms
  ```

### Example output

```json
{
  "output": "Implemented the password reset flow. Added POST /auth/reset-password in src/routes/auth.ts, created the email template at src/emails/reset-password.html, and wrote unit tests in src/routes/auth.test.ts. All 12 tests pass.",
  "exitCode": 0,
  "costUsd": 0.042,
  "durationMs": 34201,
  "numTurns": 8,
  "sessionId": "abc-123",
  "prompt": "You are working in the repository..."
}
```

---

## Tips

- **Always set the working directory** to your project root so Claude Code has full context of the codebase.
- **Use effort `low` for simple tasks** (rename a variable, write a one-liner) and `high`/`max` for complex features.
- **Cap spend on automated workflows** to avoid surprises — a stuck loop can burn budget quickly.
- **Use JSON Schema** when you need Claude to return structured data that flows into downstream nodes (e.g. a list of changed files, test results, extracted fields).
- **Restrict tools** for read-only analysis tasks (`Read` only) or to prevent web access (`WebSearch` disallowed).
- **Chain multiple nodes** — use a second Claude Code node for a follow-up task like opening a pull request or notifying Slack.
- **Use expressions** to pass dynamic data into the prompt: `{{ $('Jira Trigger').item.json.fields.summary }}`

---

## License

MIT
