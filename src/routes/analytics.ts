import { Router } from 'express';
import {
  refreshInsights,
  getInsightsSummary,
  getInsightsHistory,
  getPlatformTotals,
} from '../services/analytics.js';
import { computeTrends, aiTrendSummary } from '../services/insightAnalysis.js';

export const analyticsRouter = Router();

/** 深い傾向分析（時間帯別の初動インプレッション・文言別のリプ反応） */
analyticsRouter.get('/trends', (_req, res) => {
  res.json({ trends: computeTrends() });
});

/** AIによる傾向の自然言語サマリーと改善提案 */
analyticsRouter.post('/trends/ai', async (_req, res) => {
  try {
    const summary = await aiTrendSummary();
    res.json({ summary });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

analyticsRouter.get('/', (_req, res) => {
  res.json({
    insights: getInsightsSummary(),
    totals: getPlatformTotals(),
    history: getInsightsHistory(),
  });
});

analyticsRouter.post('/refresh', async (_req, res) => {
  try {
    const count = await refreshInsights();
    res.json({ ok: true, updated: count, insights: getInsightsSummary() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
