export interface AuditException {
  advisory: string;
  reason: string;
  owner: string;
  /** The last day it holds, like 2027-01-31. */
  reviewBy: string;
}
export const TREES: { name: string; args: string[] }[];
/** `error` as execFile gives it: null when npm ended with 0. */
export function whyNoReport(error: { killed?: boolean; code?: string | number | null } | null, stderr: string): string;
export function auditProblems(report: object, exceptions: AuditException[], today: string): string[];
export function auditNotes(report: object, exceptions: AuditException[], today: string): string[];
