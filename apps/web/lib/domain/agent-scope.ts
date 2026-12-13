// User-created personal items have no workspace. A scoped agent can also
// access its own workspace, never a sibling workspace of the same owner.
// The signed-in user's own global UI omits the scope.
export function agentScope(workspaceId?: string | null) {
  if (workspaceId === undefined) return {};
  return { workspaceId: { $in: workspaceId ? [workspaceId, null] : [null] } };
}
