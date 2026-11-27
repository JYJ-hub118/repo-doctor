import type { Advice, DimensionDetail, Finding, Report } from '../shared/types';
import { config } from './config';

/**
 * AI 只负责「把结构化体检结果翻译成接入建议」，不参与检测与评分。
 * 这样即使模型不可用，报告仍然完整、可复现。
 * 发送给模型的内容经过裁剪：不含文件内容、不含证据片段、不含密钥。
 */

function uniqueActions(findings: Finding[]): string[] {
  const actions: string[] = [];
  for (const finding of findings) {
    if (finding.severity === 'info') continue;
    if (!actions.includes(finding.suggestion)) actions.push(finding.suggestion);
    if (actions.length >= 3) break;
  }
  return actions;
}

export function buildTemplateAdvice(
  report: Pick<Report, 'score' | 'gradeLabel' | 'dimensions' | 'findings' | 'stats'>,
): Advice {
  const actions = uniqueActions(report.findings);
  const fallbacks = [
    '补充 README 的安装、启动与环境变量章节，确保新同学能独立跑通。',
    '将 .env 等本地配置加入 .gitignore，并提供 .env.example。',
    '为关键路径补充 CI（安装 → 构建 → 测试），防止回归。',
  ];
  for (const fallback of fallbacks) {
    if (actions.length >= 3) break;
    if (!actions.includes(fallback)) actions.push(fallback);
  }

  const dimText = report.dimensions.map((d) => `${d.name} ${d.score}`).join('、');
  const critical = report.findings.filter((f) => f.severity === 'critical').length;
  const high = report.findings.filter((f) => f.severity === 'high').length;

  const summary =
    `综合得分 ${report.score} 分（${report.gradeLabel}）。${dimText}。` +
    (critical > 0
      ? `发现 ${critical} 个严重风险，当前不建议直接接入生产环境，应先完成密钥轮换与清理。`
      : high > 0
        ? `存在 ${high} 个高风险项，建议修复后再接入。`
        : '未发现严重安全问题，主要缺口集中在文档与工程规范。');

  return {
    summary,
    verdict:
      report.score >= 85
        ? '整体具备接入条件，建议边接入边补齐低优先级项。'
        : report.score >= 70
          ? '具备接入基础，建议先处理高风险项并补充启动文档。'
          : '暂不建议直接接入，请先完成安全与可运行性整改。',
    actions: actions.slice(0, 3),
    source: 'template',
  };
}

interface AiPayload {
  repo: { fullName: string; language: string | null; description: string | null };
  score: number;
  gradeLabel: string;
  dimensions: { name: string; score: number; earned: number; weight: number }[];
  findings: { severity: string; category: string; title: string; file?: string; message: string }[];
  stats: { filesScanned: number; windowsScripts: number; manifests: string[]; startCommands: string[] };
}

function buildPayload(report: Report): AiPayload {
  return {
    repo: {
      fullName: report.repo.fullName,
      language: report.repo.language,
      description: report.repo.description,
    },
    score: report.score,
    gradeLabel: report.gradeLabel,
    dimensions: report.dimensions.map((d) => ({
      name: d.name,
      score: d.score,
      earned: d.earned,
      weight: d.weight,
    })),
    // 只发标题与位置，不发 evidence，避免把敏感片段二次外传
    findings: report.findings
      .filter((f) => f.severity !== 'info')
      .slice(0, 10)
      .map((f) => ({
        severity: f.severity,
        category: f.category,
        title: f.title,
        file: f.file,
        message: f.message,
      })),
    stats: {
      filesScanned: report.stats.filesScanned,
      windowsScripts: report.stats.windowsScripts.length,
      manifests: report.stats.manifests,
      startCommands: report.stats.startCommands,
    },
  };
}

const SYSTEM_PROMPT = `你是代码仓库接入评估专家。根据给定的体检数据，输出严格 JSON（不要 markdown、不要解释），结构为：
{"summary":"80-140 字中文总体评价","verdict":"一句话接入判断","actions":["具体动作1","具体动作2","具体动作3"]}
要求：
1. actions 必须具体、可执行、按优先级排序，每条不超过 40 字；
2. 不要复述分数，不要编造未提供的信息；
3. 不要输出任何密钥、文件内容或推测的隐私信息。`;

async function callOnce(report: Report, useJsonMode: boolean): Promise<Advice> {
  const res = await fetch(`${config.ai.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.ai.apiKey}`,
    },
    body: JSON.stringify({
      model: config.ai.model,
      temperature: 0.3,
      max_tokens: 600,
      ...(useJsonMode ? { response_format: { type: 'json_object' } } : {}),
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(buildPayload(report)) },
      ],
    }),
    signal: AbortSignal.timeout(config.ai.timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`AI HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI 返回内容为空');

  const jsonText = content.match(/\{[\s\S]*\}/)?.[0] ?? content;
  const parsed = JSON.parse(jsonText) as Partial<Advice>;
  if (typeof parsed.summary !== 'string' || parsed.summary.trim().length < 10) {
    throw new Error('AI 返回 summary 不合法');
  }
  if (typeof parsed.verdict !== 'string' || parsed.verdict.trim().length < 4) {
    throw new Error('AI 返回 verdict 不合法');
  }
  if (!Array.isArray(parsed.actions) || parsed.actions.length === 0) {
    throw new Error('AI 返回 actions 不合法');
  }
  const actions = parsed.actions
    .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
    .slice(0, 3)
    .map((a) => a.trim());
  if (actions.length === 0) throw new Error('AI 返回 actions 为空');

  return {
    summary: parsed.summary.trim().slice(0, 600),
    verdict: parsed.verdict.trim().slice(0, 200),
    actions,
    source: 'ai',
  };
}

export async function generateAdvice(
  report: Report,
): Promise<{ advice: Advice; ai: Report['ai'] }> {
  const template = buildTemplateAdvice(report);
  if (!config.ai.apiKey) {
    return { advice: template, ai: { enabled: false } };
  }

  try {
    const advice = await callOnce(report, true).catch((error) => {
      // 部分兼容服务不支持 response_format，去掉后重试一次
      if (error instanceof Error && error.message.includes('HTTP 400')) {
        return callOnce(report, false);
      }
      throw error;
    });
    console.info(`[ai] 建议生成成功 model=${config.ai.model}`);
    return { advice, ai: { enabled: true, model: config.ai.model } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[ai] 建议生成失败，降级为规则模板：${message}`);
    return {
      advice: template,
      ai: { enabled: false, model: config.ai.model, error: 'AI 生成失败，已使用规则模板' },
    };
  }
}

export function summarizeDimensions(dimensions: DimensionDetail[]): string {
  return dimensions.map((d) => `${d.name}:${d.score}`).join(', ');
}
