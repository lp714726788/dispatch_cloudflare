// ============================================
// 统计分析处理器
// ============================================
import { getStatistics, getUserStats, getUsers } from '../db.js';
import { isAdmin } from '../auth.js';

// GET /api/statistics
export async function statistics(request, env, { user }) {
  const url = new URL(request.url);
  const timeRange = url.searchParams.get('time_range') || 'month';

  const now = new Date();
  let startDate = null;
  switch (timeRange) {
    case 'week':
      startDate = new Date(now.getTime() - 7 * 86400000).toISOString().split('T')[0];
      break;
    case 'month':
      startDate = new Date(now.getTime() - 30 * 86400000).toISOString().split('T')[0];
      break;
    case 'quarter':
      startDate = new Date(now.getTime() - 90 * 86400000).toISOString().split('T')[0];
      break;
    case 'year':
      startDate = new Date(now.getTime() - 365 * 86400000).toISOString().split('T')[0];
      break;
  }

  const stats = await getStatistics(env.DB, user.sub, user.role, startDate);
  const userStats = isAdmin(user.role) ? await getUserStats(env.DB) : null;

  return Response.json({
    ...stats,
    user_stats: userStats,
    is_admin: isAdmin(user.role),
  });
}
