import type { DimensionDetail, DimensionKey, Finding, Report } from '../../shared/types';

/**
 * 评分模型：总分 100 = 四个维度满分之和，每个维度按「满分 - 命中问题扣分」计算。
 * 扣分只来自具体 finding，因此任何一个数字都能在报告里找到依据。
 * 维度内部有封顶，避免一处严重问题把整张表打成 0 后失去区分度。
 */

const DIMENSION_META: Record<DimensionKey, { name: string; weight: number }> = {
  readiness: { name: '可运行性', weight: 30 },
  portability: { name: '跨平台', weight: 20 },
  security: { name: '安全合规', weight: 40 },
  hygiene: { name: '工程规范', weight: 10 },
};

interface ItemDef {
  label: string;
  max: number;
  match: (finding: Finding) => boolean;
}

const ITEMS: Record<DimensionKey, ItemDef[]> = {
  readiness: [
    { label: 'README 文档', max: 15, match: (f) => f.category === 'docs' },
    { label: '依赖清单', max: 9, match: (f) => f.category === 'deps' },
    { label: '启动 / 构建脚本', max: 6, match: (f) => f.category === 'scripts' },
  ],
  portability: [
    { label: 'Windows 专用脚本', max: 10, match: (f) => f.category === 'windows' },
    { label: '硬编码绝对路径', max: 10, match: (f) => f.category === 'paths' },
  ],
  security: [
    { label: '密钥与令牌', max: 32, match: (f) => f.category === 'secrets' && !f.ruleId.startsWith('env-') },
    { label: '环境变量治理', max: 8, match: (f) => f.ruleId.startsWith('env-') },
  ],
  hygiene: [
    { label: '.gitignore', max: 3, match: (f) => f.ruleId === 'hygiene-gitignore' },
    { label: 'LICENSE', max: 3, match: (f) => f.ruleId === 'hygiene-license' },
    { label: 'CI 配置', max: 2, match: (f) => f.ruleId === 'hygiene-ci' },
    { label: '容器化', max: 2, match: (f) => f.ruleId === 'hygiene-docker' },
  ],
};

const DIMENSION_ORDER: DimensionKey[] = ['readiness', 'portability', 'security', 'hygiene'];

export function computeDimensions(findings: Finding[]): DimensionDetail[] {
  return DIMENSION_ORDER.map((key) => {
    const meta = DIMENSION_META[key];
    const items = ITEMS[key].map((def) => {
      const relevant = findings.filter((f) => f.severity !== 'info' && def.match(f));
      const rawPenalty = relevant.reduce((sum, f) => sum + f.penalty, 0);
      const penalty = Math.min(def.max, rawPenalty);
      return {
        label: def.label,
        max: def.max,
        earned: def.max - penalty,
        note: relevant.length > 0 ? `${relevant.length} 项问题` : undefined,
      };
    });

    const earned = items.reduce((sum, item) => sum + item.earned, 0);
    return {
      key,
      name: meta.name,
      weight: meta.weight,
      earned,
      score: Math.round((earned / meta.weight) * 100),
      items,
    };
  });
}

export function gradeOf(score: number): { grade: Report['grade']; gradeLabel: string } {
  if (score >= 85) return { grade: 'excellent', gradeLabel: '接入就绪' };
  if (score >= 70) return { grade: 'good', gradeLabel: '小修可接' };
  if (score >= 50) return { grade: 'fair', gradeLabel: '需要整改' };
  return { grade: 'poor', gradeLabel: '暂不建议接入' };
}
