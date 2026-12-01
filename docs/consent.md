# Consent records and the ledger

Not legal advice. ActionPotential keeps signed records of what each person agreed to and lets them withdraw at any time.
These are the business's own records; ActionPotential is not a registered consent manager under DPDP.

## What is stored

- **Consent receipt.** One per basis: purpose, channel, method (sign-up form, card given, told staff, earlier conversation),
  notice version and time. Personal values (name, phone, email) are stored only as salted hashes on the receipt. The
  receipt's payload digest is signed with the workspace's Ed25519 key.
- **Consent event.** One per "agreed" or "withdrew". Events form a hash chain per workspace: each event's hash covers the
  previous event's hash, so changing or removing one event breaks every link after it.

## The `/consent` page (owner only)

- Checks the stored ledger on every visit, against keys derived on the server, and names the first break if there is one.
- Lists the newest 200 events with purpose, channel, time, receipt id and hash.
- **Download the ledger export**: a JSON file (`version: 1`) with every event, every receipt's digest, key id and
  signature, and the public keys. It holds no names, phone numbers or email addresses.
- **Check the file**: upload an export (up to 10 MB). The file is checked and not kept, and nothing is written.
  - A file for this workspace is checked against this workspace's own keys, so a file re-signed with another key fails.
  - A file for another workspace can only be checked against the keys inside it. A pass then shows the file is
    consistent, not who signed it.
- Shows the workspace public signing key (SPKI PEM), its key id and a SHA-256 fingerprint.

## The public signing key

Each workspace has its own key, derived with HKDF-SHA-256 from the server's consent master key and the workspace's
`signing_key_id` (`k1` for a signed-up workspace, `demo-…` for each demo copy). The key is therefore different for every
workspace and is not printed here. Open `/consent` as the owner to read it, or take `publicKeys` from a ledger export.
Compare the fingerprint on `/consent` with the one you get from the export:

```sh
node -e 'const k=require("crypto").createPublicKey(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).publicKeys.k1);console.log(require("crypto").createHash("sha256").update(k.export({type:"spki",format:"der"})).digest("hex"))' ledger-export.json
```

## What a check can and cannot find

A check recomputes every link in the chain and every signature. It finds an event that was changed, reordered or
removed from the middle, a receipt that was changed, and a signature that does not match.

It cannot yet tell whether the newest events were removed (open item OI-2). Signed ledger checkpoints of the chain head
(AC-R12.8, Post-GP) will close that gap.
