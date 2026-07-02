import type { DataDictionary } from '../types';

// Canonical in-code copy of the synthetic support-ticket data dictionary.
// The files under examples/synthetic-metadata/*.json are the serialized form of
// this object (used by readMetadata). Everything here is fictional.

export const SYNTHETIC_DATA_DICTIONARY: DataDictionary = {
  tables: [
    { schema: 'demo', name: 'demo_tickets', approxRowCount: 5000, tableComment: 'Support tickets created by customers, with status, priority, and created/resolved timestamps.' },
    { schema: 'demo', name: 'demo_ticket_events', approxRowCount: 20000, tableComment: 'Timestamped lifecycle events for each ticket.' },
    { schema: 'demo', name: 'demo_customers', approxRowCount: 800, tableComment: 'Customers who open tickets.' },
    { schema: 'demo', name: 'demo_agents', approxRowCount: 50, tableComment: 'Support agents who resolve tickets.' },
    { schema: 'demo', name: 'demo_teams', approxRowCount: 8, tableComment: 'Support teams that agents belong to.' },
    { schema: 'demo', name: 'demo_service_levels', approxRowCount: 3, tableComment: 'SLA targets in minutes per priority.' },
    { schema: 'demo', name: 'demo_ticket_tags', approxRowCount: 6000, tableComment: 'Tags applied to tickets.' },
  ],
  columns: [
    { schema: 'demo', table: 'demo_tickets', name: 'ticket_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_tickets', name: 'customer_id', ordinalPosition: 2, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_tickets', name: 'agent_id', ordinalPosition: 3, dataType: 'bigint', isNullable: true },
    { schema: 'demo', table: 'demo_tickets', name: 'team_id', ordinalPosition: 4, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_tickets', name: 'status', ordinalPosition: 5, dataType: 'varchar', isNullable: false, columnComment: 'open | in_progress | resolved | closed' },
    { schema: 'demo', table: 'demo_tickets', name: 'priority', ordinalPosition: 6, dataType: 'varchar', isNullable: false, columnComment: 'low | medium | high' },
    { schema: 'demo', table: 'demo_tickets', name: 'created_at', ordinalPosition: 7, dataType: 'datetime', isNullable: false },
    { schema: 'demo', table: 'demo_tickets', name: 'resolved_at', ordinalPosition: 8, dataType: 'datetime', isNullable: true },

    { schema: 'demo', table: 'demo_ticket_events', name: 'event_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_ticket_events', name: 'ticket_id', ordinalPosition: 2, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_ticket_events', name: 'event_type', ordinalPosition: 3, dataType: 'varchar', isNullable: false },
    { schema: 'demo', table: 'demo_ticket_events', name: 'event_timestamp', ordinalPosition: 4, dataType: 'datetime', isNullable: false },

    { schema: 'demo', table: 'demo_customers', name: 'customer_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_customers', name: 'customer_name', ordinalPosition: 2, dataType: 'varchar', isNullable: false },
    { schema: 'demo', table: 'demo_customers', name: 'region', ordinalPosition: 3, dataType: 'varchar', isNullable: false },

    { schema: 'demo', table: 'demo_agents', name: 'agent_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_agents', name: 'agent_name', ordinalPosition: 2, dataType: 'varchar', isNullable: false },
    { schema: 'demo', table: 'demo_agents', name: 'team_id', ordinalPosition: 3, dataType: 'bigint', isNullable: false },

    { schema: 'demo', table: 'demo_teams', name: 'team_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_teams', name: 'team_name', ordinalPosition: 2, dataType: 'varchar', isNullable: false },

    { schema: 'demo', table: 'demo_service_levels', name: 'service_level_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_service_levels', name: 'priority', ordinalPosition: 2, dataType: 'varchar', isNullable: false },
    { schema: 'demo', table: 'demo_service_levels', name: 'sla_minutes', ordinalPosition: 3, dataType: 'int', isNullable: false },

    { schema: 'demo', table: 'demo_ticket_tags', name: 'ticket_tag_id', ordinalPosition: 1, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_ticket_tags', name: 'ticket_id', ordinalPosition: 2, dataType: 'bigint', isNullable: false },
    { schema: 'demo', table: 'demo_ticket_tags', name: 'tag_name', ordinalPosition: 3, dataType: 'varchar', isNullable: false },
  ],
  relationships: [
    { kind: 'foreign_key', from: { schema: 'demo', table: 'demo_tickets', column: 'customer_id' }, to: { schema: 'demo', table: 'demo_customers', column: 'customer_id' }, constraintName: 'fk_ticket_customer', confidence: 1, reason: 'FK constraint' },
    { kind: 'foreign_key', from: { schema: 'demo', table: 'demo_tickets', column: 'agent_id' }, to: { schema: 'demo', table: 'demo_agents', column: 'agent_id' }, constraintName: 'fk_ticket_agent', confidence: 1, reason: 'FK constraint' },
    { kind: 'foreign_key', from: { schema: 'demo', table: 'demo_tickets', column: 'team_id' }, to: { schema: 'demo', table: 'demo_teams', column: 'team_id' }, constraintName: 'fk_ticket_team', confidence: 1, reason: 'FK constraint' },
    { kind: 'foreign_key', from: { schema: 'demo', table: 'demo_agents', column: 'team_id' }, to: { schema: 'demo', table: 'demo_teams', column: 'team_id' }, constraintName: 'fk_agent_team', confidence: 1, reason: 'FK constraint' },
    { kind: 'foreign_key', from: { schema: 'demo', table: 'demo_ticket_events', column: 'ticket_id' }, to: { schema: 'demo', table: 'demo_tickets', column: 'ticket_id' }, constraintName: 'fk_event_ticket', confidence: 1, reason: 'FK constraint' },
    { kind: 'foreign_key', from: { schema: 'demo', table: 'demo_ticket_tags', column: 'ticket_id' }, to: { schema: 'demo', table: 'demo_tickets', column: 'ticket_id' }, constraintName: 'fk_tag_ticket', confidence: 1, reason: 'FK constraint' },
    { kind: 'inferred', from: { schema: 'demo', table: 'demo_tickets', column: 'priority' }, to: { schema: 'demo', table: 'demo_service_levels', column: 'priority' }, confidence: 0.5, reason: 'name-convention match on priority' },
  ],
};
