import { useEffect, useState } from 'react';
import { Alert, App as AntApp, Button, Skeleton, Tooltip } from 'antd';
import {
  ArrowLeftOutlined,
  BulbOutlined,
  CopyOutlined,
  GithubOutlined,
  InfoCircleOutlined,
  LinkOutlined,
  ReloadOutlined,
  StarFilled,
} from '@ant-design/icons';
import type { DimensionDetail, DimensionKey, Report, Severity } from '../../shared/types';
import { ApiError, api } from '../api';
import { DimensionRadar } from '../components/DimensionRadar';
import { CATEGORY_LABEL, RiskTable } from '../components/RiskTable';
import { ScoreRing } from '../components/ScoreRing';
import { SEVERITY_META, SeverityTag } from '../components/SeverityTag';
import { SiteHeader } from '../components/SiteHeader';
import { navigate } from '../router';

const DIMENSION_COLORS: Record<DimensionKey, string> = {
  readiness: '#6366f1',
  portability: '#0ea5e9',
  security: '#f43f5e',
  hygiene: '#10b981',
};

const RISK_SEVERITIES: Array<'critical' | 'high' | 'medium' | 'low'> = ['critical', 'high', 'medium', 'low'];

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', { hour12: false });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function RepoAvatar({ owner, name }: { owner: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <div className="repo-avatar avatar-fallback">{name.slice(0, 1).toUpperCase()}</div>;
  }
  return (
    <img
      className="repo-avatar"
      src={`https://github.com/${owner}.png?size=96`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function DimensionCard({ dimension }: { dimension: DimensionDetail }) {
  const color = DIMENSION_COLORS[dimension.key];
  return (
    <article className="card dim-card">
      <div className="dim-head">
        <span className="dim-name">
          <i style={{ background: color }} />
          {dimension.name}
        </span>
        <span className="dim-score">
          {dimension.score}
          <small>/100</small>
        </span>
      </div>
      <div className="dim-bar">
        <span style={{ width: `${dimension.score}%`, background: color }} />
      </div>
      <div className="dim-meta">
        {dimension.earned} / {dimension.weight} 分
      </div>
      <ul className="dim-items">
        {dimension.items.map((item) => (
          <li key={item.label}>
            <span>{item.label}</span>
            <span className={item.earned === item.max ? 'ok' : ''}>
              {item.earned}/{item.max}
              {item.note ? ` · ${item.note}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </article>
  );
}

export default function ReportPage({ id }: { id: string }) {
  const { message } = AntApp.useApp();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setReport(null);
    setError('');
    api
      .getReport(id)
      .then((result) => {
        if (alive) setReport(result);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : '报告加载失败，请稍后重试');
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const copy = async (text: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(`${label}已复制`);
    } catch {
      message.error('复制失败，请手动选择文本');
    }
  };

  if (error) {
    return (
      <div className="report-page">
        <SiteHeader />
        <main className="report-main">
          <div className="card report-error">
            <Alert type="error" showIcon message="报告加载失败" description={error} />
            <Button type="primary" onClick={() => navigate('#/')}>
              返回首页
            </Button>
          </div>
        </main>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="report-page">
        <SiteHeader />
        <main className="report-main">
          <div className="card">
            <Skeleton active paragraph={{ rows: 10 }} />
          </div>
        </main>
      </div>
    );
  }

  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of report.findings) counts[finding.severity] += 1;
  const riskTotal = RISK_SEVERITIES.reduce((sum, severity) => sum + counts[severity], 0);
  const topRisks = report.findings.filter((finding) => finding.severity !== 'info').slice(0, 5);
  const manifests = report.stats.manifests ?? [];
  const startCommands = report.stats.startCommands ?? [];
  const windowsScripts = report.stats.windowsScripts ?? [];

  return (
    <div className="report-page">
      <SiteHeader />
      <main className="report-main">
        <div className="report-breadcrumb">
          <button type="button" onClick={() => navigate('#/')}>
            <ArrowLeftOutlined /> 重新体检
          </button>
          <span>/</span>
          <span>{report.repo.fullName}</span>
        </div>

        <section className="card repo-header">
          <div className="repo-main">
            <RepoAvatar owner={report.repo.owner} name={report.repo.name} />
            <div className="repo-copy">
              <div className="repo-title-row">
                <h1>{report.repo.fullName}</h1>
                <a className="repo-link" href={report.repo.url} target="_blank" rel="noreferrer">
                  <GithubOutlined /> 在 GitHub 打开
                </a>
              </div>
              <p className="repo-desc">{report.repo.description || '该仓库未填写描述。'}</p>
              <div className="repo-meta">
                <button
                  type="button"
                  className="meta-chip mono"
                  title="复制完整 commit SHA"
                  onClick={() => void copy(report.repo.commitSha, 'Commit')}
                >
                  {report.repo.commitSha.slice(0, 7)} <CopyOutlined />
                </button>
                <span className="meta-chip">{report.repo.defaultBranch}</span>
                {report.repo.language ? <span className="meta-chip">{report.repo.language}</span> : null}
                {report.repo.license ? <span className="meta-chip">{report.repo.license}</span> : null}
                <span className="meta-chip">
                  <StarFilled /> {report.repo.stars}
                </span>
              </div>
              <p className="repo-scanned">
                扫描于 {formatDate(report.createdAt)} · 报告基于 commit {report.repo.commitSha.slice(0, 7)}
                {report.repo.commitDate ? `（${formatDate(report.repo.commitDate)}）` : ''}
              </p>
            </div>
          </div>
          <div className="repo-actions">
            <Button icon={<LinkOutlined />} onClick={() => void copy(window.location.href, '报告链接')}>
              复制链接
            </Button>
            <Button type="primary" icon={<ReloadOutlined />} onClick={() => navigate('#/')}>
              再测一个
            </Button>
          </div>
        </section>

        <section className="score-grid">
          <div className="card score-card">
            <ScoreRing score={report.score} grade={report.grade} />
            <div className="score-side">
              <span className={`grade-pill grade-${report.grade}`}>{report.gradeLabel}</span>
              <h2>接入就绪度</h2>
              <p className="score-verdict">{report.advice.verdict || '请查看下方风险清单与修复建议。'}</p>
              <div className="risk-counts">
                {RISK_SEVERITIES.map((severity) => (
                  <div key={severity} className={`risk-count count-${severity}`}>
                    <strong>{counts[severity]}</strong>
                    <span>{SEVERITY_META[severity].label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="card radar-card">
            <div className="card-head">
              <h2>能力雷达</h2>
              <span className="muted">单维度满分 100</span>
            </div>
            <DimensionRadar dimensions={report.dimensions} />
          </div>
        </section>

        <section className="dimension-grid">
          {report.dimensions.map((dimension) => (
            <DimensionCard key={dimension.key} dimension={dimension} />
          ))}
        </section>

        <section className="card advice-card">
          <div className="advice-head">
            <div className="advice-title">
              <span className="spark">
                <BulbOutlined />
              </span>
              <h2>接入建议</h2>
              <span className={`source-pill ${report.advice.source}`}>
                {report.advice.source === 'ai' ? 'AI 生成' : '规则模板'}
              </span>
            </div>
            <Tooltip title="AI 只根据体检摘要生成建议，不参与检测与评分，报告可以完全离线复现。">
              <InfoCircleOutlined className="muted" />
            </Tooltip>
          </div>
          <p className="advice-summary">{report.advice.summary}</p>
          <p className="advice-verdict">{report.advice.verdict}</p>
          <ol className="advice-actions">
            {report.advice.actions.map((action, index) => (
              <li key={`${action}-${index}`}>
                <span className="action-index">{index + 1}</span>
                {action}
              </li>
            ))}
          </ol>
          {report.ai.error ? (
            <Alert style={{ marginTop: 14 }} type="info" showIcon message={report.ai.error} />
          ) : null}
        </section>

        <section className="risk-layout">
          <div className="card risk-list">
            <h2>主要风险清单</h2>
            {topRisks.length === 0 ? (
              <p className="muted">没有发现中高风险项，保持当前状态即可。</p>
            ) : (
              topRisks.map((finding, index) => (
                <div key={finding.id} className="risk-item">
                  <span className="risk-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="risk-body">
                    <div className="risk-title">
                      <SeverityTag severity={finding.severity} />
                      <strong>{finding.title}</strong>
                      {finding.penalty > 0 ? <span className="risk-penalty">-{finding.penalty}</span> : null}
                    </div>
                    <p>{finding.message}</p>
                    <span className="mono risk-file">
                      {finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ''}` : CATEGORY_LABEL[finding.category]}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="card risk-dist">
            <h2>风险分布</h2>
            <div className="dist-bar">
              {riskTotal === 0 ? (
                <span className="dist-empty" />
              ) : (
                RISK_SEVERITIES.filter((severity) => counts[severity] > 0).map((severity) => (
                  <span
                    key={severity}
                    className={`dist-seg seg-${severity}`}
                    style={{ width: `${(counts[severity] / riskTotal) * 100}%` }}
                    title={`${SEVERITY_META[severity].label} ${counts[severity]} 项`}
                  />
                ))
              )}
            </div>
            <div className="dist-legend">
              {([
                ...RISK_SEVERITIES.map((severity) => [severity, counts[severity]] as const),
                ['info', counts.info] as const,
              ]).map(([severity, count]) => (
                <div key={severity} className="legend-row">
                  <span>
                    <i style={{ background: SEVERITY_META[severity].color }} />
                    {SEVERITY_META[severity].label}
                  </span>
                  <strong>{count}</strong>
                </div>
              ))}
            </div>
            <p className="risk-note">按严重度与扣分排序；完整问题（含证据与修复建议）见下方表格。</p>
          </div>
        </section>

        <section className="card table-card">
          <div className="card-head">
            <h2>全部风险</h2>
            <span className="muted">展开任意一行查看脱敏证据与修复建议</span>
          </div>
          <RiskTable findings={report.findings} />
        </section>

        <section className="card stats-card">
          <div className="card-head">
            <h2>扫描统计</h2>
            <span className="muted">基于 commit {report.repo.commitSha.slice(0, 7)}</span>
          </div>
          <div className="stats-grid">
            <div className="stat">
              <span>扫描文件</span>
              <strong>{report.stats.filesScanned}</strong>
            </div>
            <div className="stat">
              <span>跳过文件</span>
              <strong>{report.stats.filesSkipped}</strong>
            </div>
            <div className="stat">
              <span>读取内容</span>
              <strong>{formatBytes(report.stats.bytesScanned)}</strong>
            </div>
            <div className="stat">
              <span>耗时</span>
              <strong>{(report.stats.durationMs / 1000).toFixed(1)}s</strong>
            </div>
          </div>

          {report.stats.truncated ? (
            <Alert
              style={{ marginTop: 14 }}
              type="warning"
              showIcon
              message="仓库文件过多，本次只扫描了前 4000 个文件，评分可能不完整。"
            />
          ) : null}

          <div className="stats-lists">
            <div>
              <h3>依赖清单</h3>
              <div className="chip-list">
                {manifests.length > 0 ? (
                  manifests.map((manifest) => (
                    <span key={manifest} className="stat-chip mono">
                      {manifest}
                    </span>
                  ))
                ) : (
                  <span className="muted">未检测到</span>
                )}
              </div>
            </div>
            <div>
              <h3>启动命令</h3>
              <div className="chip-list">
                {startCommands.length > 0 ? (
                  startCommands.map((command) => (
                    <span key={command} className="stat-chip mono">
                      {command}
                    </span>
                  ))
                ) : (
                  <span className="muted">未检测到</span>
                )}
              </div>
            </div>
            <div>
              <h3>Windows 脚本（{windowsScripts.length}）</h3>
              <div className="win-list">
                {windowsScripts.length > 0 ? (
                  windowsScripts.slice(0, 8).map((script) => (
                    <span key={script.path} className="stat-chip mono">
                      {script.path}
                    </span>
                  ))
                ) : (
                  <span className="muted">未检测到</span>
                )}
                {windowsScripts.length > 8 ? (
                  <span className="muted">还有 {windowsScripts.length - 8} 个…</span>
                ) : null}
              </div>
            </div>
          </div>
        </section>

        <p className="report-footnote">
          报告基于 {report.repo.fullName}@{report.repo.commitSha.slice(0, 7)} · 引擎 v{report.version} ·
          检测在服务端完成，密钥原文不会回传
        </p>
      </main>
    </div>
  );
}
