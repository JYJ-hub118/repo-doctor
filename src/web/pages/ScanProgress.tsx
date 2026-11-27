import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Progress } from 'antd';
import { ArrowLeftOutlined, CheckOutlined, ReloadOutlined } from '@ant-design/icons';
import type { ScanJobView } from '../../shared/types';
import { ApiError, api } from '../api';
import { SiteHeader } from '../components/SiteHeader';
import { navigate } from '../router';

const STEPS = [
  { label: '解析仓库地址', hint: '校验链接、默认分支与最新 commit' },
  { label: '下载仓库快照', hint: '按 commit 拉取 tarball 并检查大小' },
  { label: '解压与遍历', hint: '跳过依赖、构建产物与二进制文件' },
  { label: '执行规则检测', hint: '文档 / 依赖 / 跨平台 / 密钥 / 规范' },
  { label: '生成评分与建议', hint: '计算加权得分，输出修复清单' },
];

const THRESHOLDS = [15, 38, 72, 94, 100];

function stepIndex(progress: number): number {
  if (progress < THRESHOLDS[0]) return 0;
  if (progress < THRESHOLDS[1]) return 1;
  if (progress < THRESHOLDS[2]) return 2;
  if (progress < THRESHOLDS[3]) return 3;
  return 4;
}

export default function ScanProgressPage({ id }: { id: string }) {
  const [job, setJob] = useState<ScanJobView | null>(null);
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const navigated = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let stopped = false;
    let pollTimer = 0;

    const poll = async (): Promise<void> => {
      try {
        const next = await api.getScan(id);
        if (stopped) return;
        setJob(next);

        if (next.status === 'done' && next.reportId) {
          if (!navigated.current) {
            navigated.current = true;
            navigate(`#/report/${next.reportId}`);
          }
          return;
        }
        if (next.status === 'error') {
          setError(next.error || '扫描失败，请稍后重试');
          return;
        }
        pollTimer = window.setTimeout(() => void poll(), 900);
      } catch (err) {
        if (stopped) return;
        setError(err instanceof ApiError ? err.message : '无法获取扫描进度，请稍后重试');
      }
    };

    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(pollTimer);
    };
  }, [id]);

  const retry = async (): Promise<void> => {
    const lastUrl = sessionStorage.getItem('repoDoctor:lastUrl');
    if (!lastUrl) {
      navigate('#/');
      return;
    }
    setRetrying(true);
    setError('');
    try {
      const next = await api.startScan(lastUrl);
      navigate(`#/scan/${next.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '重新发起失败，请返回首页重试');
    } finally {
      setRetrying(false);
    }
  };

  const progress = job?.progress ?? 0;
  const currentIndex = stepIndex(progress);

  return (
    <div className="scan-page">
      <SiteHeader />
      <main className="scan-main">
        {error ? (
          <div className="card scan-error">
            <Alert type="error" showIcon message="体检没有完成" description={error} />
            <div className="scan-error-actions">
              <Button icon={<ArrowLeftOutlined />} onClick={() => navigate('#/')}>
                返回首页
              </Button>
              <Button type="primary" icon={<ReloadOutlined />} loading={retrying} onClick={() => void retry()}>
                重新体检
              </Button>
            </div>
            <p className="scan-tip">如果是 GitHub 限流，配置服务端 GITHUB_TOKEN 后可提升到 5000 次/小时。</p>
          </div>
        ) : (
          <div className="scan-stage">
            <div className="scan-visual" aria-hidden="true">
              <div className="scan-ring ring-1" />
              <div className="scan-ring ring-2" />
              <div className="scan-ring ring-3" />
              <div className="scan-sweep" />
              <div className="scan-core">
                <span>{progress}%</span>
              </div>
            </div>

            <div className="scan-panel">
              <span className="scan-kicker">正在体检</span>
              <h1>{job?.repo || '准备扫描…'}</h1>
              <p className="scan-message">{job?.message || '正在连接扫描服务'}</p>

              <Progress
                percent={progress}
                showInfo={false}
                strokeColor={{ from: '#6366f1', to: '#34d399' }}
                size={['100%', 10]}
              />
              <div className="scan-meta">
                <span>{progress}%</span>
                <span>已用时 {elapsed}s · 通常 10–30 秒</span>
              </div>

              <ol className="scan-steps">
                {STEPS.map((step, index) => {
                  const done = progress >= THRESHOLDS[index];
                  const active = !done && index === currentIndex;
                  return (
                    <li key={step.label} className={done ? 'done' : active ? 'active' : ''}>
                      <span className="step-dot">
                        {done ? <CheckOutlined /> : <i />}
                      </span>
                      <div>
                        <strong>{step.label}</strong>
                        <span>{step.hint}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>

              <p className="scan-tip">
                扫描在服务端完成，命中的密钥只以脱敏形式展示；报告会标注本次扫描所基于的 commit。
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
