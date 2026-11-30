'use strict';

const {
  canReadProject,
  canWriteProject,
  hasGlobalRole,
  hasProjectRole,
  hasRole,
} = require('../lib/authorization');

const GLOBAL_READ = new Set([ 'system_admin', 'audit_admin', 'security_admin' ]);
const GLOBAL_WRITE = new Set([ 'system_admin', 'security_admin' ]);

module.exports = () => {
  return async function authenticate(ctx, next) {
    if ([ '/login', '/health' ].includes(ctx.path) || ctx.path.startsWith('/public/')) return next();
    const userId = ctx.session.userId;
    if (!userId) {
      if (ctx.path.startsWith('/api/')) ctx.throw(401, '请先登录');
      ctx.redirect('/login');
      return;
    }
    const result = await ctx.app.db.query(`
      SELECT u.id, u.username, u.display_name, u.last_project_id,
             COALESCE(json_agg(json_build_object('code', r.code, 'scope', r.scope, 'projectId', ur.project_id))
               FILTER (WHERE r.code IS NOT NULL), '[]'::json) AS roles
      FROM users u
      LEFT JOIN user_roles ur ON ur.user_id = u.id
      LEFT JOIN roles r ON r.id = ur.role_id
      WHERE u.id = $1 AND u.is_active = true
      GROUP BY u.id`, [ userId ]);
    if (!result.rows.length) {
      ctx.session = null;
      if (ctx.path.startsWith('/api/')) ctx.throw(401, '登录已失效');
      ctx.redirect('/login');
      return;
    }
    ctx.state.user = result.rows[0];
    ctx.state.roles = result.rows[0].roles || [];
    const projects = await ctx.app.db.query(`
      SELECT DISTINCT p.id, p.name, p.status, p.source_project_id
      FROM projects p
      WHERE EXISTS (
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND ur.project_id IS NULL
          AND r.code IN ('system_admin', 'audit_admin', 'security_admin')
      ) OR EXISTS (
        SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id = $1 AND ur.project_id = p.id
          AND r.code IN ('project_admin', 'operator')
      )
      ORDER BY p.name`, [ userId ]);
    ctx.state.projects = projects.rows;
    const sessionProject = projects.rows.find(project => project.id === ctx.session.currentProjectId);
    const rememberedProject = projects.rows.find(project => project.id === result.rows[0].last_project_id);
    const selectedProject = sessionProject || rememberedProject || projects.rows[0] || null;
    if (selectedProject) {
      ctx.session.currentProjectId = selectedProject.id;
      ctx.state.currentProject = selectedProject;
    } else {
      delete ctx.session.currentProjectId;
      ctx.state.currentProject = null;
    }

    const roles = ctx.state.roles;
    const currentProject = ctx.state.currentProject;
    const responsibleChapterResult = currentProject
      ? await ctx.app.db.query(`
          SELECT chapter_id
          FROM chapter_responsibilities
          WHERE project_id = $1 AND user_id = $2`, [ currentProject.id, userId ])
      : { rows: [] };
    ctx.state.responsibleChapterIds = responsibleChapterResult.rows.map(row => String(row.chapter_id));
    ctx.state.capabilities = {
      globalRead: hasGlobalRole(roles, GLOBAL_READ),
      globalWrite: hasGlobalRole(roles, GLOBAL_WRITE),
      systemAdmin: hasRole(roles, 'system_admin'),
      auditRead: hasGlobalRole(roles, GLOBAL_READ),
      anyProjectAdmin: roles.some(role => role.projectId && role.code === 'project_admin'),
      hasCurrentProject: Boolean(currentProject),
      currentProjectAdmin: Boolean(currentProject && hasRole(roles, 'project_admin', currentProject.id)),
      currentProjectMember: Boolean(currentProject && hasProjectRole(roles, currentProject.id)),
      canReadCurrentProject: Boolean(currentProject && canReadProject(roles, currentProject.id)),
      canWriteCurrentProject: Boolean(currentProject && canWriteProject(roles, currentProject.id)),
      hasChapterResponsibilities: responsibleChapterResult.rows.length > 0,
    };
    await next();
  };
};
