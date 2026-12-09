// The day-0 freeze checklist: snapshot what the readout will be judged against, so nobody
// re-baselines later. Each item names what is frozen, how, and who holds the evidence.

import type { CharterInput } from './schema.ts';
import { addDays } from './fiscal.ts';

export interface FreezeItem {
  id: string;
  what: string;
  how: string;
  owner: string;
}

export function freezeChecklist(input: CharterInput): FreezeItem[] {
  const pre0 = addDays(input.proof.day0, -input.proof.window_days);
  const pre1 = addDays(input.proof.day0, -1);
  return [
    {
      id: 'F1_open_opportunities',
      what: `Every open opportunity on the target accounts at the end of ${addDays(input.proof.day0, -1)}: id, account, stage, amount, close date, probability, forecast category, created date, owner.`,
      how: 'CRM export, stored by both parties with its sha256 written on this page.',
      owner: 'Customer RevOps',
    },
    {
      id: 'F2_stage_history',
      what: 'The stage-history records for those opportunities up to day 0 (stage, amount, close date, probability, with timestamps), plus the field history of forecast category and owner.',
      how: 'Export them now. A stage-history record exists only when stage, amount, probability, or close date changed, and other field history has limited retention, so neither is reconstructable later.',
      owner: 'Customer RevOps',
    },
    {
      id: 'F3_assignment',
      what: 'The assignment file: account, seller, segment, arm, start day, seed, assignment id, input sha256.',
      how: 'Generated on the live page from the account list; both parties keep the file and its sha256.',
      owner: 'Vendor proof lead',
    },
    {
      id: 'F4_roster',
      what: 'Seller roster and the account-to-seller map on day 0.',
      how: 'Any territory change during the proof is logged with its date; reassigned accounts keep their original arm.',
      owner: 'Customer sales operations',
    },
    {
      id: 'F5_pre_period',
      what: `Pre-period values of every compared metric, ${pre0} to ${pre1}, and for the same weeks one year before the window (${addDays(input.proof.day0, -364)} to ${addDays(input.proof.day0, -364 + input.proof.window_days - 1)}), for the same accounts.`,
      how: 'Same queries as the readout, run on day 0; results and query text hashed.',
      owner: 'Customer RevOps',
    },
    {
      id: 'F6_definitions',
      what: 'Metric ids, definitions, sources of truth, windows, and the decision rule on this charter.',
      how: 'The metric-set fingerprint on this page; the readout must carry the same fingerprint.',
      owner: 'Both signatories',
    },
    {
      id: 'F7_conversions',
      what: 'The pre-agreed conversion of each rung to the next, with the history window and query used.',
      how: "Computed from the customer's trailing four quarters and written into the ladder before day 0.",
      owner: 'Customer finance',
    },
    {
      id: 'F8_calendar',
      what: 'Fiscal calendar and quarter-end dates covering the window and the readout.',
      how: 'Copied from the finance calendar; the fiscal-calendar check on this page uses it.',
      owner: 'Customer finance',
    },
    {
      id: 'F9_workflow_version',
      what: `The workflow under test (${input.workflow.name}, ${input.workflow.version}) and its release notes.`,
      how: 'Any change during the proof is logged with its date and goes through the guardrails.',
      owner: 'Vendor proof lead',
    },
  ];
}
