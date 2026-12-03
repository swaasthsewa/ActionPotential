# Reminders, calendar files and the morning brief

A reminder is a note to yourself about a person, due on a day. A person can have any number of open reminders. They sit
next to the one suggestion the App makes for each person (the next action), which does not change.

## What it does

- **Add a reminder** on a person's page: a due day, a kind (follow up, call, meeting or other) and an optional note of up
  to 500 characters. The day is today or later, up to two years ahead.
- **"I sent it · remind me on …"** on the Approval desk sets a reminder to check for their reply: 1, 3 or 7 days, or a day
  you choose. A reply, a won or a lost closes it.
- **Today** lists the reminders due this week, overdue first, each with **Done** and **Snooze** (1 day, 3 days, or a day
  you choose). A snoozed reminder comes back on its day.
- **Calendar files.** Each reminder has an `.ics` download, and Today offers the next 7 days as one file. A file holds the
  person's first name, the kind and the note. Emails and long digit runs in a note are replaced with "[removed]".
- **The morning brief** (opt in, on Admin, Integrations). Give an HTTPS webhook address, its format (Slack, Discord or
  Zapier) and a local time. Each day, within 15 minutes of that time, the App posts the counts (reminders due, drafts
  waiting, overdue) and up to 10 first names. It is the only message the App posts anywhere, and it goes to your own tool.

## Limits

- Only reminders for active people. A withdrawn person's reminder still shows, with "do not contact them, mark this done".
- The webhook address must be HTTPS on port 443 and resolve to a public address. Local, private and cloud metadata
  addresses are refused when you save it and again on every send. Redirects are not followed.
- A brief is tried at most 3 times (on a timeout, a network error, 429 or a 5xx) and is skipped for that day if the Worker
  was down for more than an hour after the chosen time. The page shows the webhook's host only; the full address is
  stored encrypted.

## Troubleshooting

- **A reminder is not on Today.** Today shows reminders due within the next 7 days. Later ones are on the person's page.
- **"Remind me" refused the day.** The day was in the past or more than two years ahead.
- **The brief did not arrive.** Check that the webhook still accepts posts (a Slack or Discord webhook can be revoked), and
  that the time is in your workspace's time zone. Saving the settings again checks the address at once.
