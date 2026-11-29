'use strict';

function safeBodyKeys(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  return Object.keys(body).filter(key => ![ '_csrf', 'password', 'passwordConfirm', 'apiKey', 'file' ].includes(key)).slice(0, 100);
}

module.exports = () => async function audit(ctx, next) {
  const method = String(ctx.method || '').toUpperCase();
  const shouldRecord = [ 'POST', 'PUT', 'PATCH', 'DELETE' ].includes(method)
    && ![ '/login', '/logout' ].includes(ctx.path)
    && !ctx.path.startsWith('/public/');
  await next();
  if (!shouldRecord || !ctx.session?.userId || ctx.status >= 400) return;
  try {
    await ctx.app.db.query(`
      INSERT INTO audit_logs (actor_user_id, action, entity_type, metadata)
      VALUES ($1, $2, 'http_mutation', $3::jsonb)`, [
      ctx.session.userId,
      `http_${method.toLowerCase()}`,
      JSON.stringify({
        path: ctx.path,
        query: Object.keys(ctx.query || {}).slice(0, 50),
        bodyKeys: safeBodyKeys(ctx.request.body),
        status: ctx.status,
        ip: ctx.ip || null,
        userAgent: String(ctx.get('user-agent') || '').slice(0, 300) || null,
      }),
    ]);
  } catch (error) {
    ctx.app.logger.warn(`[audit] failed to record ${method} ${ctx.path}: ${error.message}`);
  }
};
