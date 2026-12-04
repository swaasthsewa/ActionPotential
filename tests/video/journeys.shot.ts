// User journeys for the screenshot book and the video (docs/manual): four journeys, six people, run against a live site as a
// real user would, one step at a time. Each journey runs in fresh demo copies, so a run can be repeated (`--repeat-each=2`);
// later runs vary the data (other cards, tags, channels, names) and record video only. Recorded by the "journeys" project of
// playwright.video.config.ts. All names, numbers and addresses are synthetic; nothing leaves the site (wa.me is stubbed).
import { expect, test, type Page } from "@playwright/test";
import { cardPhoto, demoAction, demoImport, handOverLink, open, persona, settled } from "../e2e/demo-helpers.ts";
import { Book, DESKTOP, PHONE, type Journey, type Person } from "./book.ts";

test.describe.configure({ timeout: 420_000 });

const pick = <T>(run: number, options: readonly T[]): T => options[run % options.length] as T;

/** The booth form address of an event in this person's demo copy (the standee's text under the QR code). */
async function boothForm(page: Page, event: string): Promise<string> {
  await open(page, "/events");
  await page.getByRole("link", { name: event }).first().click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
  await settled(page);
  return new URL((await page.locator(".poster-url").first().innerText()).trim()).pathname;
}

async function scrollTo(page: Page, region: string | RegExp): Promise<void> {
  const r = page.getByRole("region", { name: region }).first();
  await r.scrollIntoViewIfNeeded();
  await r.hover({ position: { x: 30, y: 16 } }).catch(() => undefined);
}

// ---------------------------------------------------------------- Journey 1: the owner's morning

const SANJAY: Person = { id: "owner", name: "Sanjay, the owner", role: "Runs Sharma Educational Supplies and decides who to follow up" };

const MORNING: Journey = {
  id: "1-owner",
  title: "Sanjay's morning: from a chat export to a follow-up he sends himself",
  story:
    "Sanjay owns a school stationery business. His buyers write to him on WhatsApp and by email, and he meets new ones at " +
    "expos. This morning he brings in last month's chat and mailbox, checks what was found, revives a deal that went quiet, " +
    "and plans a thank-you to the people he met. Nothing is sent by ActionPotential: every message opens in his own app.",
  people: [SANJAY],
};

test("journey 1: the owner's morning", async ({ browser }, info) => {
  const book = new Book(MORNING, browser, info);
  const run = book.run;
  const page = await book.open(SANJAY, DESKTOP);
  try {
    await page.goto("/demo");
    await settled(page);
    await book.step(page, SANJAY, "Open the demo", "On the demo page, pick a role. Each sign-in gets its own private copy of a sample business, so nothing you do reaches anyone else.");
    await persona(page, "Owner");
    await book.step(page, SANJAY, "Today", "Today is the first page after sign-in: what needs you now, the four numbers that matter, and the demo actions that load sample data.");

    await demoImport(page, "chat");
    await book.step(page, SANJAY, "Import a WhatsApp chat", 'Run "Import the sample WhatsApp chat". 600 Hinglish messages become people, organisations, prices quoted and promises made. Each finding is marked Simulated in the demo.');
    await scrollTo(page, "Promises");
    const promise = page.getByRole("region", { name: "Promises" }).locator("li.app-card").filter({ hasText: "Overdue" }).first();
    await promise.locator("details summary").first().click();
    await book.step(page, SANJAY, "See the exact line", "Open Why? on any finding to see the message it came from. An overdue promise is marked so you can keep your word.");

    await demoImport(page, "mailbox");
    await scrollTo(page, "What was kept and skipped");
    await book.step(page, SANJAY, "Import a mailbox", 'Run "Import the sample mailbox". Newsletters and mailing lists are skipped with the reason, and a thread where you owe a reply is called out.');

    await open(page, "/review");
    const rows = page.getByRole("region", { name: "Details to check" }).locator("li.app-card");
    await rows.first().scrollIntoViewIfNeeded();
    await book.step(page, SANJAY, "Check what the AI was unsure of", "The Review queue holds findings to confirm, edit or reject, and possible duplicates to merge. Nothing uncertain reaches a person's record on its own.");
    const editable = rows.filter({ has: page.locator("details > summary", { hasText: /^Edit$/ }) }).first();
    if (await editable.count()) {
      await editable.getByText("Edit", { exact: true }).click();
      const value = editable.locator("input[name=value]");
      await value.fill(`${(await value.inputValue()).trim()} (checked)`);
      await editable.getByRole("button", { name: "Save and confirm" }).click();
      await page.waitForURL(/\/review\?done=edited$/);
      await settled(page);
      await book.step(page, SANJAY, "Correct a finding", "Edit, then Save and confirm: the corrected value is kept and the item leaves the queue.");
    }

    await open(page, "/people?q=Priya%20Nair");
    await page.locator("main li.app-card").filter({ hasText: "Priya Nair" }).getByRole("link", { name: "Priya Nair" }).first().click();
    await page.waitForURL(/\/people\/[0-9a-f-]{36}$/);
    await settled(page);
    const board = page.getByRole("region", { name: "Click or hover any fact to trace it back to its source" });
    await board.scrollIntoViewIfNeeded();
    const node = board.locator(".source-node").filter({ has: page.locator(".source-kind", { hasText: pick(run, ["WhatsApp export", "Mailbox thread", "Card read"]) }) }).first();
    if (await node.count()) await node.click();
    await book.step(page, SANJAY, "One person from three places", "Priya Nair met Sanjay at a book fair, then wrote on WhatsApp and by email. The Stitch board joins the three into one person; click a source to trace each fact back to its line.");

    await open(page, "/pipeline");
    await book.step(page, SANJAY, "The pipeline", "Every deal sits in a column by stage, each with a next action and the reason for it.");

    await open(page, "/demo");
    const travel = page.getByRole("region", { name: "Time travel" });
    if (await travel.count()) {
      await travel.scrollIntoViewIfNeeded();
      await travel.getByRole("button", { name: "+30 days", exact: true }).click();
      await page.waitForURL((u) => u.searchParams.has("clock"));
      await settled(page);
      await page.getByRole("region", { name: "Time travel" }).scrollIntoViewIfNeeded();
      await book.step(page, SANJAY, "Move the clock 30 days", "In a demo copy you can move the clock forward, to see what a quiet month does: deals go quiet and reminders fall due. Reset brings it back.");
    }

    await open(page, "/revival");
    const deal = page.locator("li.autopsy-card").filter({ hasText: "Kabir Mehta" }).first();
    await deal.scrollIntoViewIfNeeded();
    await book.step(page, SANJAY, "Revival: why a deal went quiet", "Revival lists deals that stopped moving, with the reason (here: they went quiet after the price) and a score for how worth reviving each is.");
    const channel = pick(run, ["whatsapp", "email"]);
    await deal.locator("select[name=channel]").selectOption(channel).catch(() => undefined);
    await deal.locator("input[name=reasonNow]").fill(pick(run, ["Our new term prices start next month.", "We have a new range of lab notebooks."]));
    await deal.getByRole("button", { name: "Update draft on the Approval Desk" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
    await settled(page);
    const draft = page.locator("main li.desk-card").filter({ hasText: "Kabir Mehta" }).first();
    await draft.scrollIntoViewIfNeeded();
    await book.step(page, SANJAY, "The Approval desk", "The revival draft waits here with the evidence it used and a number check. Keys: J and K move between drafts, E edits, A approves, S skips.");
    await draft.getByRole("button", { name: "Approve" }).click();
    await page.waitForURL((u) => u.pathname === "/approvals");
    await settled(page);
    const approved = page.locator("main li.desk-card").filter({ hasText: "Kabir Mehta" }).first();
    await approved.scrollIntoViewIfNeeded();
    await book.step(page, SANJAY, "Approved, not sent", "Approving does not send anything. The draft now offers to open in your own WhatsApp or mail app, with the message filled in.");
    const link = await handOverLink(page, approved.getByRole("button", { name: /^Open in / }).first());
    expect(link).toMatch(/^(https:\/\/wa\.me\/|mailto:)/);
    await page.waitForTimeout(1500);
    await open(page, "/approvals");
    const sent = page.locator("main").getByRole("button", { name: /^I sent it/ }).first();
    await sent.scrollIntoViewIfNeeded();
    await page.getByRole("radio", { name: pick(run, ["In 1 day", "In 3 days"]), exact: true }).first().check();
    await book.step(page, SANJAY, "Say when you sent it", 'After sending from your own app, press "I sent it" and pick when to be reminded to check for a reply.');
    await sent.click();
    await page.waitForURL((u) => u.searchParams.get("outcome") === "sent");
    await settled(page);
    await open(page, "/");
    await scrollTo(page, "Reminders due");
    await book.step(page, SANJAY, "The reminder on Today", "Today now shows the reminder, with Done, Snooze and a calendar file you can add to your own calendar.");

    await open(page, "/campaigns/new");
    // A follow-up to people who agreed to one (a marketing wave would need a marketing opt-in, which the sample has from no one).
    await page.getByLabel("Purpose", { exact: true }).selectOption("follow_up");
    await page.waitForURL(/\/campaigns\/new\?.*purpose=follow_up/);
    await settled(page);
    await page.getByLabel("Channel", { exact: true }).selectOption(pick(run, ["whatsapp", "email"]));
    await page.waitForURL(new RegExp(`channel=${pick(run, ["whatsapp", "email"])}`), { timeout: 15_000 }).catch(() => undefined);
    await settled(page);
    await page.getByLabel("Campaign name").fill(pick(run, ["Expo thank you", "New term catalogue"]));
    await page.getByLabel("Message").fill("Hello {name}, thank you for visiting our stall. The new term catalogue is ready; reply if you would like a copy.");
    // An email campaign also needs a subject.
    const subject = page.getByLabel("Email subject");
    if (await subject.count()) await subject.fill("Our new term catalogue");
    await page.locator("#campaign-counts").scrollIntoViewIfNeeded().catch(() => undefined);
    await book.step(page, SANJAY, "Plan a campaign", "A campaign goes only to people who agreed to that purpose on that channel. The counts show who is eligible and why the others are left out.");
    await page.getByRole("button", { name: "Save campaign" }).click();
    await page.waitForURL(/\/campaigns\/[0-9a-f-]{36}/);
    await settled(page);
    const launch = page.getByRole("button", { name: "Launch wave 1" });
    if (await launch.count()) {
      await launch.click();
      await page.waitForURL(/done=launched/);
      await settled(page);
      await book.step(page, SANJAY, "Launch a wave", "Launching a wave makes one draft per eligible person, each with their receipt's withdraw link. They wait on the Approval desk like any other draft.");
    } else {
      await page.getByRole("region", { name: "Audience now" }).scrollIntoViewIfNeeded();
      await book.step(page, SANJAY, "No one is eligible yet", "With nobody eligible on this channel the wave cannot launch, and the page says why for each group left out.");
    }

    await open(page, "/consent");
    await book.step(page, SANJAY, "The consent ledger", "Every agreement and withdrawal is an event in a hash-linked, signed ledger. The check on this page recomputes every link.");
  } finally {
    await book.close();
  }
});

// ---------------------------------------------------------------- Journey 2: at the booth

const ROHIT: Person = { id: "staff", name: "Rohit, booth staff", role: "Works the stall at the Delhi Stationery Expo" };

const BOOTH: Journey = {
  id: "2-booth",
  title: "Rohit at the booth: cards in two taps, even when the network drops",
  story:
    "Rohit staffs the stall at a stationery expo with his phone. Visitors hand him cards; some agree to a follow-up, some " +
    "are not asked. The hall's network comes and goes. Expo Mode saves each card on the phone first and sends it when it can.",
  people: [ROHIT],
};

test("journey 2: booth staff at the expo, on a phone", async ({ browser }, info) => {
  const book = new Book(BOOTH, browser, info);
  const run = book.run;
  const page = await book.open(ROHIT, PHONE);
  try {
    await persona(page, "Booth staff");
    await book.step(page, ROHIT, "Sign in as booth staff", "Booth staff see the events and the people they capture. Owner pages, like campaigns and admin, are not offered.");
    await open(page, "/events");
    await page.getByRole("link", { name: "Delhi Stationery Expo" }).first().click();
    await page.waitForURL(/\/events\/[0-9a-f-]{36}$/);
    await settled(page);
    await book.step(page, ROHIT, "The event", "The event page has the booth QR to print on a standee, and the recap of what was captured.");
    await page.getByRole("link", { name: "Open Expo Mode" }).click();
    await page.waitForURL(/\/capture\/[0-9a-f-]{36}$/);
    await settled(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await book.step(page, ROHIT, "Expo Mode", "Expo Mode is made for one hand: the camera, three tags, and how the visitor agreed.");

    const cards = pick(run, [
      [1, 2],
      [3, 4],
    ]);
    await page.getByRole("radio", { name: "They gave me their card for a follow-up" }).check();
    await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(cards[0]));
    await page.getByRole("button", { name: pick(run, ["Hot", "Warm"]), exact: true }).click();
    await expect(page.locator(".expo-saved")).toContainText("Saved");
    await book.step(page, ROHIT, "Capture a card", "Take the photo, tap a tag: saved. The card is read after it syncs, so the visitor is not kept waiting.");

    await page.context().setOffline(true);
    await page.getByRole("radio", { name: "Not asked" }).check();
    await page.locator(".expo-shutter input[type=file]").setInputFiles(cardPhoto(cards[1]));
    await page.getByRole("button", { name: "Cold", exact: true }).click();
    await expect(page.locator(".expo-saved")).toContainText("Saved");
    await book.step(page, ROHIT, "Offline, and not asked", "With the network off the card waits on the phone. Saving without an answer is never silent: no follow-up will be drafted, and the visitor QR is one tap away.");
    const show = page.locator(".expo-ask").getByRole("button", { name: /visitor QR/ }).first();
    if (await show.count()) {
      await show.click();
      await book.step(page, ROHIT, "Ask now with the visitor QR", "The visitor scans the QR with their own phone and chooses what they agree to. Their answer is theirs, not staff's.");
    }
    await page.context().setOffline(false);
    await expect(page.locator(".expo-status")).toHaveText(/Nothing waiting to sync/, { timeout: 30_000 });
    await page.locator(".expo-status").scrollIntoViewIfNeeded();
    await book.step(page, ROHIT, "Back online", "When the network returns, every waiting card is sent once.");
  } finally {
    await book.close();
  }
});

// ---------------------------------------------------------------- Journey 3: a visitor, and what the owner sees

const ASHA: Person = { id: "visitor", name: "Asha, a visitor", role: "A school buyer who scans the booth QR" };
const OWNER_3: Person = { id: "owner", name: "Sanjay, the owner", role: "Sees the visitor's answer arrive" };

const VISITOR: Journey = {
  id: "3-visitor",
  title: "Asha at the booth: she agrees herself, keeps a receipt, and can change her mind",
  story:
    "Asha buys stationery for a school. At the stall she scans the QR code with her own phone, says yes to a follow-up and " +
    "gets a signed receipt. Later she withdraws, from the same receipt. Sanjay sees each change on his side.",
  people: [ASHA, OWNER_3],
};

test("journey 3: a visitor at the booth, and the owner's side", async ({ browser }, info) => {
  const book = new Book(VISITOR, browser, info);
  const run = book.run;
  const owner = await book.open(OWNER_3, DESKTOP);
  const visitor = await book.open(ASHA, PHONE);
  try {
    await persona(owner, "Owner");
    const form = await boothForm(owner, "Delhi Stationery Expo");
    await owner.locator("#visitor-qr, .standee-qr").first().scrollIntoViewIfNeeded().catch(() => undefined);
    await book.step(owner, OWNER_3, "The booth QR", "The event page shows the booth QR for the standee. It opens the event's booth form; it is not a receipt and holds no personal data.");

    await visitor.goto(form);
    await settled(visitor);
    await book.step(visitor, ASHA, "Scan and open the form", "The QR opens a short form on the visitor's own phone: the business's name, what they will be contacted about, and how.");
    const name = pick(run, ["Asha Rao", "Imran Shaikh"]);
    await visitor.locator("input[name=name]").fill(name);
    await visitor.locator("input[name=email]").fill(`${name.toLowerCase().replace(" ", ".")}.${Date.now() % 100000}@example.com`);
    await visitor.locator("input[value=follow_up]").check();
    const send = visitor.getByRole("button", { name: "Send" });
    await expect(send).toBeEnabled({ timeout: 30_000 });
    await book.step(visitor, ASHA, "Choose what to agree to", "Each purpose is its own box, and none is ticked for you.");
    await send.click();
    await visitor.waitForURL(/\/c\/r\/[A-Za-z0-9_-]+/);
    await settled(visitor);
    await book.step(visitor, ASHA, "The receipt", "The visitor gets a signed receipt of exactly what they agreed to. The link is theirs to keep.");

    await open(owner, "/approvals");
    const waiting = owner.locator("main li.desk-card").filter({ hasText: name }).first();
    if (await waiting.count()) await waiting.scrollIntoViewIfNeeded();
    await book.step(owner, OWNER_3, "A draft for the visitor", "On Sanjay's desk, a follow-up for the visitor waits for his approval, with the receipt as its basis.");

    const purpose = visitor.locator('li.passport-purpose[data-purpose="follow_up"]');
    await purpose.scrollIntoViewIfNeeded();
    await purpose.getByRole("button", { name: "Withdraw this purpose" }).click();
    await visitor.waitForURL(/withdrawn=follow_up/);
    await settled(visitor);
    await visitor.locator('li.passport-purpose[data-purpose="follow_up"]').scrollIntoViewIfNeeded();
    await book.step(visitor, ASHA, "Withdraw in one tap", "On the same receipt the visitor withdraws a purpose. It is recorded at once as a new event; the earlier one is kept.");

    await open(owner, "/approvals");
    const blocked = owner.locator("main li.desk-card").filter({ hasText: "Blocked" }).first();
    if (await blocked.count()) await blocked.scrollIntoViewIfNeeded();
    await book.step(owner, OWNER_3, "The draft is blocked", "Sanjay's waiting draft is now blocked with the reason. It cannot be approved, and the visitor's name and words are hidden.");
  } finally {
    await book.close();
  }
});

// ---------------------------------------------------------------- Journey 4: a college fair, a student under 18 and a parent

const NEHA: Person = { id: "admissions", name: "Neha, admissions officer", role: "Runs the college's stall at a college fair" };
const AARAV: Person = { id: "student", name: "Aarav, a student", role: "16, interested in the college" };
const KAVITA: Person = { id: "guardian", name: "Kavita, his mother", role: "Decides whether the college may write" };

const FAIR: Journey = {
  id: "4-college-fair",
  title: "A college fair: the student is under 18, so his mother decides",
  story:
    "Neha runs a college's stall at a college fair. Aarav, 16, wants to hear about admissions. The form asks his age first: " +
    "under 18, it keeps only his name and gives him a link for a parent. His mother Kavita agrees on her own phone, and the " +
    "admissions update goes to her, never to him.",
  people: [NEHA, AARAV, KAVITA],
};

test("journey 4: a college fair with a student under 18 and his guardian", async ({ browser }, info) => {
  const book = new Book(FAIR, browser, info);
  const run = book.run;
  const neha = await book.open(NEHA, DESKTOP);
  const student = await book.open(AARAV, PHONE);
  const guardian = await book.open(KAVITA, PHONE);
  try {
    await persona(neha, "Admissions officer");
    await book.step(neha, NEHA, "Sign in as the admissions officer", "The admissions officer lands on Events: the college's open house and the college fair.");
    const form = await boothForm(neha, "BrightFuture College Fair");
    await book.step(neha, NEHA, "The college fair", "At a college fair the booth form asks the visitor's age before anything else.");

    await student.goto(form);
    await settled(student);
    await book.step(student, AARAV, "Is the visitor over 18?", "The student answers the age question first.");
    await student.getByRole("button", { name: "No, I am under 18" }).click();
    const studentName = pick(run, ["Aarav Patel", "Diya Menon"]);
    await student.locator("input[name=name]").fill(studentName);
    await student.locator("input[name=guardian_contact]").fill(pick(run, ["kavita.patel@patel-family.example.com", "suresh.menon@menon-family.example.com"]));
    const send = student.getByRole("button", { name: "Send" });
    await expect(send).toBeEnabled({ timeout: 30_000 });
    await book.step(student, AARAV, "Only a name, and a parent's contact", "Under 18, the form keeps only the student's name and a parent's or guardian's phone or email. No consent is taken from the student.");
    await send.click();
    await student.waitForURL(/\/c\/g\/[A-Za-z0-9_-]{22}\?new=1$/);
    await settled(student);
    const link = new URL(student.url()).pathname;
    await book.step(student, AARAV, "A link for the parent", "The student gets a link and a QR code to send to a parent. The college sends nothing itself.");

    await guardian.goto(link);
    await settled(guardian);
    await book.step(guardian, KAVITA, "The parent reads the request", "The parent sees who is asking, what for (admissions updates only, never marketing) and how to say no.");
    await guardian.locator("input[name=guardian_name]").fill(pick(run, ["Kavita Patel", "Suresh Menon"]));
    await guardian.locator("select[name=relation]").selectOption("parent");
    await guardian.locator("input[name=agree]").check();
    await guardian.getByRole("button", { name: "I agree" }).click();
    await guardian.waitForURL(/\?receipt=[A-Za-z0-9_-]{22}$/);
    await settled(guardian);
    await book.step(guardian, KAVITA, "The parent agrees and gets a receipt", "The parent's agreement is recorded with its own signed receipt.");

    await open(neha, "/approvals");
    const update = neha.locator("main li.desk-card").filter({ hasText: /admissions/i }).first();
    if (await update.count()) await update.scrollIntoViewIfNeeded();
    await book.step(neha, NEHA, "An admissions update, to the parent", "On the desk, an admissions update waits, addressed to the parent's own contact, never to the student. Approve it, then open it in your own mail app.");
  } finally {
    await book.close();
  }
});
