// Contracts between CR-02 zones (CR2-R2.10, design "Contracts"). Z0 writes each contract file in Wave 0 with a stub that
// throws NotBuilt; the implementing zone replaces the stub body and keeps the signature. A signature change is a request to
// Z0. The zone letters are those of `.kiro/specs/action-potential-cr-02/design.md`.

export type ZoneId = "ZA" | "ZB" | "ZC" | "ZD" | "ZE" | "ZF" | "ZG" | "ZH" | "ZI" | "ZJ" | "ZK" | "ZL";

/** Thrown by a contract stub until its implementing zone builds it. */
export class NotBuilt extends Error {
  readonly contract: string;
  readonly zone: ZoneId;
  constructor(contract: string, zone: ZoneId) {
    super(`${contract} is not built yet (zone ${zone}, CR-02)`);
    this.name = "NotBuilt";
    this.contract = contract;
    this.zone = zone;
  }
}

/** Every contract file and the zone that implements it, for the Wave 0 test and the agent brief. */
export const CONTRACTS: readonly { file: string; zone: ZoneId | "Z0"; exports: readonly string[] }[] = [
  { file: "src/modules/drafts/contracts.ts", zone: "ZB", exports: ["composeDraft"] },
  { file: "src/modules/next-action/contracts.ts", zone: "ZD", exports: ["scheduleReminder", "listReminders", "snooze", "done"] },
  { file: "src/modules/consent/contracts.ts", zone: "ZF", exports: ["eligibleAudience"] },
  { file: "src/modules/people/contracts.ts", zone: "ZC", exports: ["createPersonManual"] },
  { file: "src/ops/contracts.ts", zone: "ZJ", exports: ["ownIdentifiers", "goLiveStatus"] },
  { file: "src/modules/consent/ledger/contracts.ts", zone: "ZI", exports: ["verificationKeyBundle"] },
  { file: "src/modules/imports/contracts.ts", zone: "ZG", exports: ["importSnippet"] },
  { file: "src/platform/ai-gateway/budget-contracts.ts", zone: "ZJ", exports: ["isBudgetRefusal", "budgetRefusalWords"] },
  { file: "src/platform/account-mail/contracts.ts", zone: "ZA", exports: ["sendAccountMail"] },
  { file: "components/shell/app-page.tsx", zone: "Z0", exports: ["AppPage"] },
];
