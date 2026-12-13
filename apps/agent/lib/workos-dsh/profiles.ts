export function getAgentProfiles() {
  return { list: () => [
    { name: "default", mode: "primary", description: "工作区任务执行" },
    { name: "explore", mode: "subagent", description: "只读研究与资料核验" },
    { name: "general", mode: "subagent", description: "独立子任务" },
  ] };
}
