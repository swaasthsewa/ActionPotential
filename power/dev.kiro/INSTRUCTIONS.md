# ActionPotential

This power connects Kiro to an ActionPotential workspace through its MCP server (`mcp/main.ts`). It can read the workspace
and create drafts for the owner's approval. It never approves, hands over, sends, withdraws consent for someone or deletes
anything: those are clicks in the App, and the server refuses them.

## Setup

1. In the App, the owner opens Admin, Integrations, and creates an MCP key. It is shown once. A new key stops the old one
   working, and the owner can revoke a key there at any time.
2. Set these environment variables where Kiro runs, and approve them in Kiro's "Mcp Approved Env Vars" setting:
   - `AP_HOME`: the folder of your ActionPotential checkout (the server runs `$AP_HOME/mcp/main.ts` with Node 22).
   - `AP_MCP_KEY`: the key from step 1.
   - `AP_DATABASE_URL`: the App's database URL for the `ap_app` role (the same value as the App's `DATABASE_URL`).
   - `AP_APP_BASE_URL`, `AP_CONSENT_MASTER_KEY`, `AP_AUTH_SECRET`: the same values as the App's `APP_BASE_URL`,
     `CONSENT_MASTER_KEY` and `AUTH_SECRET`.
   - `AP_SANDBOX_MODE`: `true` or `false`, as in the App.
3. Never paste a key or a database URL into `mcp.json` or a chat. `mcp.json` holds environment references only.

## Tools

| Tool | Use it to |
|---|---|
| `today` | See what needs the user: reviews waiting, follow-ups due, revival candidates, drafts waiting, and the recent and coming Events with their dates (`recentEvents`) |
| `search_people` | Find people by name, organisation, Event or tag (`hot`, `warm`, `cold`) |
| `people_without_basis` | List the people with no consent in force for any purpose, with or without a tag or Event. Reads only |
| `get_timeline` | Read one person's history across sources, with evidence |
| `import_status` | Check an import's progress and findings |
| `explain_consent` | Read a person's consent basis, receipts and history. Changes nothing |
| `revival_candidates` | List stalled deals, highest score first, with the reason each stalled |
| `draft_follow_up` | Create a draft for approval. The consent check decides `waiting` or `blocked` |
| `verify_ledger` | Check the consent chain and name the first break, if any |

## Rules for the agent

- A withdrawn or erased person comes back as a status only. Do not try to find their details another way.
- Every draft goes to the Approval desk in the App (`/approvals`). Tell the user to approve and hand over there.
- When a result carries `"label": "Simulated"`, say that the value is *Simulated* (the workspace is in Sandbox mode).
- When a call is refused, show the reason the server gives. Do not retry with another key.

## Skills

- `event-follow-up`: who to follow up first after an Event, with drafts for approval and the consent gaps.
- `consent-audit`: verify the consent chain and list the people with no basis to contact them.
