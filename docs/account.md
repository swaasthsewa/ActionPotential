# Your account: sign-up, password reset, business details and going live

## What it does

- **Sign-up.** While sign-up is closed (the site setting `SIGNUP_OPEN`, closed by default), `/signup` says how to ask for
  an invite and "Create an account" is not offered on sign-in. Invite links from a workspace owner always work.
- **Forgot password.** "Forgot password" on sign-in takes your email and always gives the same answer, so it never says
  whether an address has an account. A reset link is mailed to the account's own address, works once and lasts 30 minutes;
  using it signs you out everywhere else. While this site has no email sender, the page says "Email is not set up for this
  site yet. Ask your workspace owner for a reset link."
- **Reset links from a person.** A workspace owner can make a reset link for a member (Admin, Members). A site operator can
  make one for a workspace owner. The link is shown once to the person who made it, to pass on.
- **Business details** (Admin): your business's own phone numbers, email addresses, GSTIN and product codes. A draft may
  mention these without a source; the first two phones and emails also go on the contact card visitors can save from your
  booth form.
- **Going live.** A new workspace starts in Sandbox mode. Admin, Workspace shows its status and what is still needed (a
  grievance contact, a plan). A site operator moves it out of Sandbox mode, with a reason, and can move it back; both are
  in your audit log.

## Limits

- At most 3 mailed reset links per account per 30 minutes.
- An owner cannot make a reset link for themselves.
- Each kind of business detail holds at most 50 entries.

## Troubleshooting

- **The reset link says it has expired or was used.** Ask for a new one; only the newest link works.
- **A draft with your own phone number is held back.** Add the number under Admin, Business details.
