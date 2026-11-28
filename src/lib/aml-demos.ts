import type { BybitTransferQuery } from "./bybit";

export type AmlDemo = {
  name: string;
  description: string;
  transfer: BybitTransferQuery;
};

export const amlDemoGroups = {
  "Flagged for review": [
    {
      name: "Direct ETH transfer",
      description: "Follow a flagged ETH transfer and its linked Ethereum activity.",
      transfer: { day: "first", edge_id: "353740", query: "0x004011d284694f013c4079a18afede006c792426bd1e17783f69b065805d4ce9" },
    },
    {
      name: "Direct token transfer",
      description: "Inspect a flagged token transfer, including its asset and counterparties.",
      transfer: { day: "first", edge_id: "9909", query: "0x0085abb10611a46b804015da4915f5ca7bff421973893f5dbbf898822e87e716" },
    },
    {
      name: "Indirect transfer",
      description: "Review a flagged transfer recorded as involving an intermediary.",
      transfer: { day: "first", edge_id: "325316", query: "0x4f5f7ba657bf518d383828183087978b452b99da6cde0c9b94739b8d72a8c5ef" },
    },
    {
      name: "Token swap",
      description: "Review a flagged swap and inspect its related asset leg.",
      transfer: { day: "first", edge_id: "333942", query: "0x9abdf683220e7944a6940839fbc39b0fc9a42103424d12ca7a29b96c07d464bd" },
    },
    {
      name: "Cross-chain bridge",
      description: "Inspect the Ethereum transfer and the Bitcoin destination listed in its bridge metadata.",
      transfer: { day: "second", edge_id: "513597", query: "0x117d28a66f0e15f40ce568a572f85a3005be91d610288d0cc798b3de1054d1f6" },
    },
    {
      name: "Multi-hop dispersal",
      description: "Trace linked transfers as ETH fans out to several addresses across multiple hops.",
      transfer: { day: "first", edge_id: "386604", query: "0x84f0d4b3b6151022cb171d48835796a0add23f3fee61fdc8521eda9e8a6eedd1" },
    },
    {
      name: "Dispersal with bridge activity",
      description: "Inspect dispersed ETH flows and linked Bitcoin bridge metadata in one investigation.",
      transfer: { day: "first", edge_id: "401650", query: "0x339844e0726eff48f323faddb9b5e6e37e481327c190fa841ad2131303e63410" },
    },
  ],
  "Comparison": [
    {
      name: "Token swap · Not flagged",
      description: "Compare the evidence and review decision for a swap that was not flagged.",
      transfer: { day: "first", edge_id: "428893", query: "0xed917cca34402f0c4704d9f945c408f393dba8acc963a1250dae4b4b8b862057" },
    },
  ],
} satisfies Record<string, AmlDemo[]>;
