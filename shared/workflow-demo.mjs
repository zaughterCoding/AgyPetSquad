const source = 'demo';

export const demoSteps = [
  [0, (store, _autoDismissMs, scope) => store.startWorkflow({
    title: '构建 AgyPetSquad 多 AI 协作桌宠',
    geminiActivity: '梳理召唤机制、角色交互与验收标准…',
    tasks: [
      { id: 't-1', title: '实现后端状态引擎与 MCP 接口', assignee: 'codex' },
      { id: 't-3', title: '分析算法与配额缓存策略', assignee: 'deepseek' },
      { id: 't-2', title: '接入状态流和角色动效', assignee: 'claude' },
      { id: 't-4', title: '验收四位伙伴的协作流程', assignee: 'gemini' },
    ], source, ...scope,
  })],
  [2500, (store, _autoDismissMs, scope) => {
    store.updateTask({ taskId: 't-1', status: 'in_progress', source, ...scope });
    return store.recordHandoff({
      from: 'gemini', to: 'codex', taskId: 't-1', summary: '移交后端状态模型与 MCP 接口约定',
      artifact: 'state.json · MCP', toActivity: '实现状态存储、MCP 工具与 SSE 推送…', source, ...scope,
    });
  }],
  [7500, (store, _autoDismissMs, scope) => {
    store.updateTask({ taskId: 't-3', status: 'in_progress', source, ...scope });
    return store.recordHandoff({
      from: 'gemini', to: 'deepseek', taskId: 't-3', summary: '派发算法分析和配额优化',
      toActivity: '推演并行任务与配额缓存的边界条件…', source, ...scope,
    });
  }],
  [12500, (store, autoDismissMs, scope) => {
    store.updateTask({ taskId: 't-1', status: 'done', detail: '状态存储与 MCP 接口验证通过', autoDismissMs, source, ...scope });
    store.updateTask({ taskId: 't-2', status: 'in_progress', source, ...scope });
    return store.recordHandoff({
      from: 'codex', to: 'claude', taskId: 't-2', summary: '移交实时状态 API 和交接事件',
      artifact: '/api/state · /api/events', toActivity: '制作角色动作与任务面板…', autoDismissMs, source, ...scope,
    });
  }],
  [17500, (store, autoDismissMs, scope) => {
    store.updateTask({ taskId: 't-4', status: 'review', source, ...scope });
    store.updateTask({ taskId: 't-3', status: 'done', detail: '算法与配额缓存验证通过', autoDismissMs, source, ...scope });
    store.recordHandoff({
      from: 'deepseek', to: 'gemini', taskId: 't-4', summary: '交付算法验证与配额优化结果', autoDismissMs, source, ...scope,
    });
    store.updateTask({ taskId: 't-2', status: 'done', detail: '角色动作与任务面板已就绪', autoDismissMs, source, ...scope });
    return store.recordHandoff({
      from: 'claude', to: 'gemini', taskId: 't-4', summary: '交付角色动效和任务面板，请氖基米验收',
      toActivity: '逐项验收状态同步、配额与角色动画…', autoDismissMs, source, ...scope,
    });
  }],
  [21500, (store, autoDismissMs, scope) => store.finishWorkflow({
    summary: '状态同步、配额显示与角色交接均通过验收。', autoDismissMs, source, ...scope,
  })],
];

export function writeDemoSnapshot(store, autoDismissMs, scope = {}) {
  const project = store.resolveProjectId(scope);
  let state = demoSteps[0][1](store, autoDismissMs, { ...scope, project: scope.project?.trim() || project });
  for (const [, apply] of demoSteps.slice(1, -1)) {
    state = apply(store, autoDismissMs, { project, followProject: false });
  }
  return state;
}
