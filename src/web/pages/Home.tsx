import { useEffect, useState } from 'react';
import { Button } from 'antd';
import {
  ArrowRightOutlined,
  CloudDownloadOutlined,
  DashboardOutlined,
  FileTextOutlined,
  GithubOutlined,
  LinkOutlined,
  SafetyCertificateOutlined,
  ToolOutlined,
  WindowsOutlined,
} from '@ant-design/icons';
import { ApiError, api } from '../api';
import type { RecentItem } from '../api';
import { SiteHeader } from '../components/SiteHeader';
import { navigate } from '../router';

const SAMPLES = [
  { label: 'octocat/Hello-World', url: 'https://github.com/octocat/Hello-World' },
  { label: 'expressjs/express', url: 'https://github.com/expressjs/express' },
  { label: 'gin-gonic/gin', url: 'https://github.com/gin-gonic/gin' },
];

const FEATURES = [
  {
    icon: <FileTextOutlined />,
    title: '可运行性',
    weight: '30 分',
    tone: 'indigo',
    desc: 'README 是否讲清安装与启动、依赖清单是否完整、有没有可直接执行的脚本。',
  },
  {
    icon: <WindowsOutlined />,
    title: '跨平台',
    weight: '20 分',
    tone: 'sky',
    desc: '识别 .bat / .cmd / .ps1 / .vbs，以及 C:\\、/Users/ 这类换环境就失效的路径。',
  },
  {
    icon: <SafetyCertificateOutlined />,
    title: '安全合规',
    weight: '40 分',
    tone: 'rose',
    desc: '扫描 sk-、AKID、Bearer、私钥与 .env 入库；命中证据全部脱敏展示。',
  },
  {
    icon: <ToolOutlined />,
    title: '工程规范',
    weight: '10 分',
    tone: 'emerald',
    desc: '.gitignore、LICENSE、CI 与容器化配置，决定项目能不能被稳定复现。',
  },
];

const STEPS = [
  {
    icon: <LinkOutlined />,
    title: '粘贴链接',
    desc: '支持完整 GitHub 链接、.git 后缀、分支链接，也可以直接输入 owner/repo。',
  },
  {
    icon: <CloudDownloadOutlined />,
    title: '服务端体检',
    desc: '按 commit 下载快照、安全解压，逐文件执行文档、路径、密钥等规则。',
  },
  {
    icon: <DashboardOutlined />,
    title: '拿到修复清单',
    desc: '四维评分 + 主要风险 + 可直接执行的动作，报告基于明确的 commit。',
  },
];

function scoreClass(grade: RecentItem['grade']): string {
  return `recent-score grade-${grade}`;
}

export default function HomePage() {
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [recent, setRecent] = useState<RecentItem[]>([]);

  useEffect(() => {
    api
      .recent()
      .then((result) => setRecent(result.items))
      .catch(() => {
        // 首页历史报告失败不影响主流程，静默降级
      });
  }, []);

  const start = async (): Promise<void> => {
    const url = value.trim();
    if (!url) {
      setError('请输入 GitHub 仓库地址');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const job = await api.startScan(url);
      sessionStorage.setItem('repoDoctor:lastUrl', url);
      navigate(`#/scan/${job.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '发起扫描失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="home">
      <section className="hero">
        <SiteHeader variant="dark" />
        <div className="hero-inner">
          <div className="hero-badge">
            <span className="live-dot" />
            48 小时实战 · Git 仓库接入体检
          </div>
          <h1>
            给每个仓库
            <br />
            <em>做一次接入体检</em>
          </h1>
          <p className="hero-sub">
            粘贴一个公开 GitHub 仓库地址，自动检查文档、依赖、启动脚本、跨平台兼容与密钥泄露风险，
            输出<strong>可解释的就绪度评分</strong>和按优先级排序的修复清单。
          </p>

          <div className="hero-input-wrap">
            <div className={`hero-input ${error ? 'has-error' : ''}`}>
              <GithubOutlined className="input-icon" />
              <input
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (error) setError('');
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void start();
                }}
                placeholder="https://github.com/owner/repo"
                spellCheck={false}
                aria-label="GitHub 仓库地址"
              />
              <Button type="primary" size="large" loading={loading} onClick={() => void start()}>
                开始体检 <ArrowRightOutlined />
              </Button>
            </div>
            {error ? <div className="hero-error">{error}</div> : null}
            <div className="sample-row">
              <span>试试：</span>
              {SAMPLES.map((sample) => (
                <button
                  key={sample.url}
                  type="button"
                  onClick={() => {
                    setValue(sample.url);
                    setError('');
                  }}
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </div>

          <div className="hero-metrics">
            <div>
              <strong>4</strong>
              <span>评分维度</span>
            </div>
            <div>
              <strong>20+</strong>
              <span>检测规则</span>
            </div>
            <div>
              <strong>20s</strong>
              <span>平均耗时</span>
            </div>
            <div>
              <strong>0</strong>
              <span>密钥原文回传</span>
            </div>
          </div>
        </div>
      </section>

      <main className="home-main">
        <section className="section">
          <div className="section-head">
            <span className="section-kicker">检查什么</span>
            <h2>四个维度，覆盖接入前最容易踩的坑</h2>
          </div>
          <div className="feature-grid">
            {FEATURES.map((feature, index) => (
              <article key={feature.title} className={`feature-card tone-${feature.tone}`}>
                <div className="feature-top">
                  <span className="feature-icon">{feature.icon}</span>
                  <span className="feature-index">0{index + 1}</span>
                </div>
                <h3>
                  {feature.title}
                  <span className="weight-pill">{feature.weight}</span>
                </h3>
                <p>{feature.desc}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="section">
          <div className="section-head">
            <span className="section-kicker">怎么工作</span>
            <h2>三步，从链接到可执行的修复清单</h2>
          </div>
          <div className="step-grid">
            {STEPS.map((step, index) => (
              <div key={step.title} className="step-card">
                <div className="step-icon">{step.icon}</div>
                <span className="step-number">STEP {index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {recent.length > 0 ? (
          <section className="section">
            <div className="section-head">
              <span className="section-kicker">最近体检</span>
              <h2>历史报告</h2>
            </div>
            <div className="recent-grid">
              {recent.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="recent-card"
                  onClick={() => navigate(`#/report/${item.id}`)}
                >
                  <div className={scoreClass(item.grade)}>{item.score}</div>
                  <div className="recent-info">
                    <strong>{item.repo.fullName}</strong>
                    <span>{item.gradeLabel} · {new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
                  </div>
                  <ArrowRightOutlined className="recent-arrow" />
                </button>
              ))}
            </div>
          </section>
        ) : null}
      </main>

      <footer className="site-footer">
        <div>
          <strong>Repo Doctor</strong>
          <span>仓库接入体检 · 48h 实战题</span>
        </div>
        <span className="footer-note">检测在服务端完成，密钥原文不回传 · 报告标注所基于的 commit</span>
      </footer>
    </div>
  );
}
