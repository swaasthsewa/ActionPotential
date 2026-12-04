---
title: Process flow
---

# Process flow

[Home](./) · [Manual](manual/) · [Gallery](gallery/) · [For reviewers](reviewers.html)

The whole product on one screen. Six lanes run from left to right: Capture, Understand, One person, Consent gate, Act
and Hand over. An outcome loops back to Today, and the Kiro build layer sits underneath. Each lane ends with one fact
from the demo.

![The whole process flow](process-flow/feature-graph.png)

## Lane by lane

**1. Capture.** Cards in Expo Mode (also offline), WhatsApp chat exports, mailbox files and pasted chats.

![Capture](process-flow/feature-graph-step-1.png)

**2. Understand.** The AI Gateway reads people, prices quoted and promises, each with the line it came from. Anything
uncertain waits on the Review queue.

![Understand](process-flow/feature-graph-step-2.png)

**3. One person.** A card, a chat and a mail thread join into one timeline. A possible match is never merged on its own.

![One person](process-flow/feature-graph-step-3.png)

**4. Consent gate.** A draft is made only for a person with a signed receipt for that purpose and channel. A withdrawal
blocks waiting drafts at once.

![Consent gate](process-flow/feature-graph-step-4.png)

**5. Act.** Revival finds deals that went quiet and says why. Every draft waits on the Approval desk.

![Act](process-flow/feature-graph-step-5.png)

**6. Hand over.** An approved draft opens in your own WhatsApp or mail app, and "I sent it" sets a reminder.

![Hand over](process-flow/feature-graph-step-6.png)

**Built in Kiro.** Specs, steering, hooks, custom agents, MCP servers and the ActionPotential Power.

![Built in Kiro](process-flow/feature-graph-step-7.png)
