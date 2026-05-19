# n8n-nodes-claude-code

An [n8n](https://n8n.io) community node that runs the [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) and returns its output as workflow data.

Use it to give any n8n workflow a fully autonomous coding agent — implement tickets, write scripts, refactor files, generate tests, or perform any task you'd normally type into Claude Code.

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

## Node Parameters

| Parameter | Type | Default | Description |
|---|---|---|---|
| **Prompt** | String | — | The task to send to Claude Code |
| **Working Directory** | String | *(n8n process dir)* | Directory Claude Code runs in — set this to your repo root |
| **Timeout (seconds)** | Number | `300` | Kill the process after N seconds. Set to `0` for no timeout. |
| **Include Stderr** | Boolean | `false` | Attach stderr to the output (useful for debugging) |

### Output fields

| Field | Description |
|---|---|
| `output` | Full text response from Claude Code (trimmed) |
| `exitCode` | Process exit code (`0` = success) |
| `prompt` | The prompt that was sent |
| `stderr` | Stderr output *(only present when Include Stderr is enabled)* |

---

## Example — Implement a Jira Ticket

This workflow triggers when a Jira ticket is moved to **In Progress**, passes the ticket description to Claude Code, and posts the result back as a comment.

### Workflow overview

```
Jira Trigger → Code (build prompt) → Claude Code → Jira (post comment)
```

### Step-by-step

**1. Jira Trigger node**

- **Event:** Issue updated
- **Filter:** `status = "In Progress"`

**2. Code node** — build the prompt

```javascript
const ticket = $input.first().json;

return [{
  json: {
    prompt: `You are working in the repository at /home/user/my-repo.

Implement the following Jira ticket. Write the code, create or modify the necessary files, and run the tests.

Ticket: ${ticket.key}
Summary: ${ticket.fields.summary}
Description:
${ticket.fields.description}

When done, output a short summary of what you changed.`,
    workingDirectory: "/home/user/my-repo",
    ticketKey: ticket.key
  }
}];
```

**3. Claude Code node**

| Parameter | Value |
|---|---|
| Prompt | `{{ $json.prompt }}` |
| Working Directory | `{{ $json.workingDirectory }}` |
| Timeout (seconds) | `600` |

**4. Jira node — Post comment**

- **Operation:** Add comment
- **Issue Key:** `{{ $('Code').item.json.ticketKey }}`
- **Comment:**
  ```
  🤖 Claude Code implemented this ticket:

  {{ $json.output }}
  ```

### Example output

```json
{
  "output": "Implemented the password reset flow. Added `POST /auth/reset-password` endpoint in `src/routes/auth.ts`, created the email template at `src/emails/reset-password.html`, and wrote unit tests in `src/routes/auth.test.ts`. All 12 tests pass.",
  "exitCode": 0,
  "prompt": "You are working in the repository..."
}
```

---

## Tips

- **Set the working directory** to your project root so Claude Code has full context of the codebase.
- **Increase the timeout** for large tasks — implementing a complex feature can take several minutes.
- **Chain multiple nodes** — use a second Claude Code node for a follow-up task like running tests or opening a pull request.
- **Use expressions** to pass dynamic data into the prompt: `{{ $('Jira Trigger').item.json.fields.summary }}`

---

## License

MIT
