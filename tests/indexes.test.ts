import { describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from './setup/app';
import { Automation, Goal, Issue, Project, SavedFilter, Sprint, Team, User, Worklog } from '@/server/models';

/** The plan the database picks for a query: true when it reads an index instead of scanning the whole collection. */
async function usesIndex(q: any): Promise<boolean> {
  const plan = JSON.stringify((await q.explain('queryPlanner')).queryPlanner.winningPlan);
  return plan.includes('IXSCAN') && !plan.includes('COLLSCAN');
}

describe('indexes that keep the app fast', () => {
  it('creates the named indexes', async () => {
    const want: [any, string[]][] = [
      [User, ['org_status_role', 'newest_users', 'org_email_unique', 'email_lookup']],
      [Team, ['org_name', 'team_projects']], [Project, ['org_archived_name']],
      [Issue, ['project_recent', 'sprint_live', 'org_status']], [Worklog, ['issue_worklogs']],
      [Sprint, ['project_sprints', 'org_state']], [Goal, ['org_goals']], [SavedFilter, ['org_filters']], [Automation, ['project_rules']],
    ];
    for (const [model, names] of want) {
      await model.init();
      const have = (await model.collection.indexes()).map((i: any) => i.name);
      expect(have, model.modelName).toEqual(expect.arrayContaining(names));
    }
  });

  it('serves the common queries from an index', async () => {
    const org = await makeOrg(); const u = await makeUser(org);
    expect(await usesIndex(User.find({ orgId: org._id, status: 'active', role: { $ne: 'guest' } }))).toBe(true);
    expect(await usesIndex(User.find({ email: 'a@b.com' }))).toBe(true);
    expect(await usesIndex(Project.find({ orgId: org._id, archived: false }).sort({ name: 1 }))).toBe(true);
    expect(await usesIndex(Team.find({ orgId: org._id }).sort({ name: 1 }))).toBe(true);
    expect(await usesIndex(Team.find({ projectIds: u._id }))).toBe(true);
    expect(await usesIndex(Issue.find({ projectId: u._id, deletedAt: null }).sort({ updatedAt: -1 }).limit(6))).toBe(true);
    expect(await usesIndex(Issue.find({ sprintId: u._id, deletedAt: null }))).toBe(true);
    expect(await usesIndex(Worklog.find({ issueId: u._id }).sort({ startedAt: -1 }))).toBe(true);
    expect(await usesIndex(Sprint.find({ projectId: u._id }).sort({ createdAt: 1 }))).toBe(true);
    expect(await usesIndex(Goal.find({ orgId: org._id }).sort({ createdAt: -1 }))).toBe(true);
    expect(await usesIndex(SavedFilter.find({ orgId: org._id }).sort({ name: 1 }))).toBe(true);
    expect(await usesIndex(Automation.find({ projectId: u._id, enabled: true, trigger: 'issue_created' }))).toBe(true);
  });
});
