# ActionPotential docs

One page per feature, plus how it was built and how it runs. To try it without an account, start with
"The demo" under Start here.

## Start here

- [For reviewers](submission.md): what was tested on the live site, the real-AI check, and how to check it yourself.
- [The demo](demo.md): a private copy of a sample business for each sign-in, with sample data only, deleted after 24 hours.
- [The manual](manual/README.md): four journeys and six people, one step and one screenshot at a time
  ([PDF](manual/ActionPotential-manual.pdf)).

## Features

- [Imports](imports.md): WhatsApp chat exports and mailbox files you export yourself; the App reads export files only.
- [People](people.md): people from cards, imports and the visitor form, or added by hand, and the person page.
- [Review queue](review-queue.md): what the App was not sure about, held for a person to decide before it is used.
- [Revival](revival.md): deals that went quiet, ranked and explained, with a short draft for your approval.
- [Approval desk](approvals.md): every message waits here until a person approves it; the App never sends one itself.
- [Campaigns](campaigns.md): one waiting draft per person who agreed to that kind of message on that channel, plus
  exports and print pages.
- [Reminders](reminders.md): notes to yourself about a person, due on a day, with calendar files and the morning brief.
- [Events and Expo Mode](expo-mode.md): events, the booth poster with its visitor QR, and card capture on a phone.
- [Consent records](consent.md): signed records of what each person agreed to, the ledger, and withdrawal at any time.
- [Your account](account.md): sign-up, password reset, business details and going live.

## Kiro and build

- [Kiro usage](kiro-usage.md): the specs, steering, hooks, MCP servers and custom agents, with links to their files.
- [MCP server and Kiro Power](mcp-and-power.md): how an assistant such as Kiro reads a workspace and drafts for approval.
- [Build log](build-log.md): every build session, in order, append-only.
- [Decisions](decisions.md): every design choice with the options weighed, append-only.
- [Task status](task-status.md): every task of the three task lists and its state, generated from the lists.
- [Permitted fixes](permitted-fixes.md): the fixes that may reach `main` after the `submission` tag.
- [Parked items](parked.md): work that could not be finished in its phase, and what it needs.
- [Inspiration](inspiration.md): projects that inspired an idea; ideas only, nothing copied.

## Ops and security

- [AWS setup](aws-setup.md): from no AWS account to a running site, step by step.
- [Security and privacy](security-and-privacy.md): what the code does to keep each workspace's data apart and protected.
