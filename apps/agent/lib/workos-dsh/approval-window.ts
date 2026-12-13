export const approvalWindowMs = 5 * 60_000;

// The same deadline applies to the polling worker and every approval endpoint.
export function unexpiredApproval() {
  return { createdAt: { $gt: new Date(Date.now() - approvalWindowMs) } };
}
