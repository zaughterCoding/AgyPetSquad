import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { AGENTS, VALID_AGENT_STATUSES, VALID_TASK_STATUSES, WorkflowStore } from '../shared/workflow-store.mjs';
import { SettingsStore } from '../shared/settings-store.mjs';
import { writeDemoSnapshot } from '../shared/workflow-demo.mjs';

const store = new WorkflowStore();
const settingsStore = new SettingsStore(store.dataDir);
const server = new McpServer({ name: 'agy-pet-squad', version: '0.2.0' });
const agent = z.enum(AGENTS);
const status = z.enum(VALID_AGENT_STATUSES);
const id = z.string().trim().min(1);
const text = z.string().optional();
const projectScope = { project: text, workspacePath: text };
const autoDismissMs = () => settingsStore.read().autoDismissSec * 1000;

function summary(state) {
  return {
    workflow: state.workflow,
    agents: Object.fromEntries(AGENTS.map((id) => [id, state.agents[id].status])),
    tasks: { done: state.tasks.filter((task) => task.status === 'done').length, total: state.tasks.length },
  };
}

function register(name, description, inputSchema, call) {
  server.registerTool(name, { description, inputSchema }, async (input) => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await call(input)) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: error.message }) }] };
    }
  });
}

async function playDemo(action, scope) {
  let instance;
  try { instance = JSON.parse(await readFile(path.join(store.dataDir, 'overlay-server.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }

  if (Number.isInteger(instance?.port) && instance.port > 0 && instance.port <= 65535 && typeof instance.token === 'string') {
    const endpoint = action === 'reset' ? '/api/reset' : '/api/demo/start';
    const response = await fetch(`http://127.0.0.1:${instance.port}${endpoint}`, {
      method: 'POST', headers: { 'X-Pet-Workflow-Instance': instance.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(scope), signal: AbortSignal.timeout(1500),
    }).catch(() => null);
    if (response?.ok) {
      const { ok, state } = await response.json();
      if (ok && state?.workflow) return { ...summary(state), demoRunning: state.demoRunning };
    } else if (response && ![403, 404, 409].includes(response.status)) {
      throw new Error(`Overlay demo request failed (HTTP ${response.status})`);
    }
  }
  const state = action === 'reset' ? store.reset(scope) : writeDemoSnapshot(store, autoDismissMs(), scope);
  return { ...summary(state), demoRunning: false };
}

register('workflow_start', 'Start a new workflow and assign its tasks.', {
  ...projectScope, title: id, tasks: z.array(z.object({ id: id.optional(), title: id, assignee: agent, detail: text })), activity: text,
}, ({ activity, ...input }) => {
  const state = store.startWorkflow({ ...input, geminiActivity: activity });
  return { ...summary(state), taskIds: state.tasks.map((task) => task.id) };
});

register('workflow_update_task', 'Update the status, assignment or details of an existing task.', {
  ...projectScope, taskId: id, status: z.enum(VALID_TASK_STATUSES), assignee: agent.optional(), detail: text, activity: text,
}, (input) => {
  const state = store.updateTask({ ...input, autoDismissMs: autoDismissMs() });
  return { ...summary(state), task: state.tasks.find((task) => task.id === input.taskId) };
});

register('workflow_handoff', 'Record a handoff and show it on the overlay.', {
  ...projectScope, from: agent, to: agent, summary: id, taskId: id.optional(), artifact: text, toActivity: text, fromActivity: text,
  fromStatus: status.optional(), toStatus: status.optional(), durationMs: z.number().min(0).max(8e15).optional(),
}, (input) => {
  const state = store.recordHandoff({ ...input, autoDismissMs: autoDismissMs() });
  return { ...summary(state), handoff: state.activeHandoff };
});

register('workflow_set_agent', 'Set an agent’s current status and activity.', {
  ...projectScope, agentId: agent, status, activity: text, currentTaskId: id.nullish(),
}, (input) => {
  const state = store.setAgent(input);
  return { ...summary(state), agent: state.agents[input.agentId] };
});

register('workflow_finish', 'Finish the workflow and optionally mark every task done.', {
  ...projectScope, summary: text, markAllDone: z.boolean().optional(),
}, (input) => summary(store.finishWorkflow({ ...input, autoDismissMs: autoDismissMs() })));

register('workflow_get_state', 'Read the current or specified project workflow.', {
  ...projectScope, includeAllProjects: z.boolean().optional(),
}, ({ project, workspacePath, includeAllProjects }) => {
  const state = store.read(store.resolveProjectId({ project, workspacePath }));
  return includeAllProjects ? { ...state, projectsMap: store.readAll().projects } : state;
});

register('workflow_select_project', 'Select a project or toggle automatic project following.', {
  projectId: id.optional(), autoFollow: z.boolean().optional(),
}, (input) => store.selectProject(input));

register('workflow_demo', 'Play the collaboration demo or reset the workflow.', {
  ...projectScope, action: z.enum(['start', 'reset']).optional(),
}, ({ action = 'start', ...scope }) => playDemo(action, scope));

register('workflow_summon', 'Summon or dismiss a companion, or change the whole stage.', {
  ...projectScope, action: z.enum(['summon', 'dismiss', 'summon_all', 'dismiss_all', 'rally', 'solo']),
  agentId: agent.optional(), status: status.optional(), activity: text, pinned: z.boolean().optional(),
}, (input) => {
  const { enabledAgents } = settingsStore.read();
  const state = store.applySummon(input, AGENTS.filter((id) => enabledAgents[id] !== false));
  return { ...summary(state), agents: state.agents };
});

register('workflow_settings', 'Read or update AgyPetSquad visibility and summon settings.', {
  enabledAgents: z.object({
    gemini: z.boolean().optional(), codex: z.boolean().optional(),
    claude: z.boolean().optional(), deepseek: z.boolean().optional(),
  }).optional(),
  companionMode: z.enum(['summon', 'always']).optional(),
  autoDismissSec: z.number().int().min(0).max(300).optional(),
}, (input) => {
  const hasPatch = Object.values(input).some((value) => value !== undefined);
  const settings = hasPatch ? settingsStore.update(input) : settingsStore.read();
  return { settings: settingsStore.toPublic(settings) };
});

await server.connect(new StdioServerTransport());
