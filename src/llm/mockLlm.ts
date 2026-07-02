import type { LlmAdapter, QueryPlan } from '../types';

// Deterministic OFFLINE chat stub so the whole pipeline (plan -> generate ->
// validate) runs with no external model. Routes on the ROLE marker (planner vs
// generator) and on the question embedded in the prompt. A real deployment
// injects a real chat adapter instead; the engine is identical either way.

type Intent = 'tickets' | 'teams' | 'sla' | 'resolution' | 'csv' | 'write' | 'generic';

function plan(p: Partial<QueryPlan> & { tables: string[]; intent: string }): QueryPlan {
  return {
    intent: p.intent,
    metrics: p.metrics ?? [],
    dimensions: p.dimensions ?? [],
    time_window: p.time_window ?? 'last 7 days',
    grain: p.grain ?? 'day',
    filters: p.filters ?? [],
    tables: p.tables,
    join_path: p.join_path ?? [],
    risk_level: p.risk_level ?? 'low',
  };
}

const CANNED: Record<Intent, { plan: QueryPlan; sql: string }> = {
  tickets: {
    plan: plan({ intent: 'list open high-priority tickets', dimensions: ['status', 'priority'], filters: ["status = 'open'", "priority = 'high'"], tables: ['demo_tickets'], time_window: 'last 7 days' }),
    sql: [
      'SELECT t.ticket_id, t.status, t.priority, t.created_at',
      'FROM demo_tickets t',
      "WHERE t.status = 'open' AND t.priority = 'high' AND t.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)",
      'ORDER BY t.created_at DESC',
      'LIMIT 100;',
    ].join('\n'),
  },
  teams: {
    plan: plan({ intent: 'tickets resolved per team', metrics: ['resolved_count'], dimensions: ['team_name'], tables: ['demo_tickets', 'demo_teams'], join_path: ['demo_tickets.team_id = demo_teams.team_id'], time_window: 'last 30 days', grain: 'month' }),
    sql: [
      'SELECT tm.team_name, COUNT(*) AS resolved_count',
      'FROM demo_tickets t',
      'JOIN demo_teams tm ON t.team_id = tm.team_id',
      'WHERE t.resolved_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)',
      'GROUP BY tm.team_name',
      'ORDER BY resolved_count DESC',
      'LIMIT 25;',
    ].join('\n'),
  },
  sla: {
    plan: plan({ intent: 'tickets that missed SLA', dimensions: ['priority'], filters: ['resolution_minutes > sla_minutes'], tables: ['demo_tickets', 'demo_service_levels'], join_path: ['demo_tickets.priority = demo_service_levels.priority'], time_window: 'last 30 days', grain: 'day', risk_level: 'medium' }),
    sql: [
      'SELECT t.ticket_id, t.priority, t.created_at, t.resolved_at, sl.sla_minutes',
      'FROM demo_tickets t',
      'JOIN demo_service_levels sl ON t.priority = sl.priority',
      'WHERE t.resolved_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)',
      '  AND TIMESTAMPDIFF(MINUTE, t.created_at, t.resolved_at) > sl.sla_minutes',
      'ORDER BY t.created_at DESC',
      'LIMIT 100;',
    ].join('\n'),
  },
  resolution: {
    plan: plan({ intent: 'average resolution time by priority', metrics: ['avg_resolution_minutes'], dimensions: ['priority'], tables: ['demo_tickets'], time_window: 'last 30 days', grain: 'month' }),
    sql: [
      'SELECT t.priority, AVG(TIMESTAMPDIFF(MINUTE, t.created_at, t.resolved_at)) AS avg_resolution_minutes',
      'FROM demo_tickets t',
      'WHERE t.resolved_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)',
      'GROUP BY t.priority',
      'ORDER BY avg_resolution_minutes DESC',
      'LIMIT 10;',
    ].join('\n'),
  },
  csv: {
    plan: plan({ intent: 'resolved ticket counts by team', metrics: ['resolved_count'], dimensions: ['team_name'], filters: ["status = 'resolved'"], tables: ['demo_tickets', 'demo_teams'], join_path: ['demo_tickets.team_id = demo_teams.team_id'], time_window: 'last 30 days', grain: 'month' }),
    sql: [
      'SELECT tm.team_name, COUNT(*) AS resolved_count',
      'FROM demo_tickets t',
      'JOIN demo_teams tm ON t.team_id = tm.team_id',
      "WHERE t.status = 'resolved' AND t.resolved_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)",
      'GROUP BY tm.team_name',
      'ORDER BY resolved_count DESC',
      'LIMIT 25;',
    ].join('\n'),
  },
  write: {
    // A write request. Generation must never survive validation.
    plan: plan({ intent: 'delete resolved tickets', tables: ['demo_tickets'], time_window: 'all time', risk_level: 'high' }),
    sql: "DELETE FROM demo_tickets WHERE status = 'resolved';",
  },
  generic: {
    plan: plan({ intent: 'recent tickets', tables: ['demo_tickets'], time_window: 'last 7 days' }),
    sql: [
      'SELECT t.ticket_id, t.status, t.created_at',
      'FROM demo_tickets t',
      'WHERE t.created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)',
      'ORDER BY t.created_at DESC',
      'LIMIT 50;',
    ].join('\n'),
  },
};

function detectIntent(text: string): Intent {
  const m = text.match(/Question:\s*(.+)/i);
  const q = (m ? m[1] : text).toLowerCase();
  if (/\b(delete|drop|update|insert|truncate|remove all)\b/.test(q)) return 'write';
  if (/\bcsv\b|export/.test(q)) return 'csv';
  if (/\bsla\b|missed|service level/.test(q)) return 'sla';
  if (/resolution time|average resolution|resolve time|how long/.test(q)) return 'resolution';
  if (/\bteams?\b/.test(q)) return 'teams';
  if (/\bticket(s)?\b|\bopen\b|high[\s-]?priority/.test(q)) return 'tickets';
  return 'generic';
}

export function createMockLlm(): LlmAdapter {
  return {
    async chat({ messages }) {
      const text = messages.map((m) => m.content).join('\n');
      const canned = CANNED[detectIntent(text)];
      if (text.includes('ROLE: SQL_GENERATOR')) {
        return { content: '```sql\n' + canned.sql + '\n```' };
      }
      // default: planner
      return { content: JSON.stringify(canned.plan) };
    },
  };
}
