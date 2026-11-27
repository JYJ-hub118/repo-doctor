import { useState } from 'react';
import { Modal } from 'antd';
import { GithubOutlined } from '@ant-design/icons';
import { navigate } from '../router';

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <span className={`logo ${small ? 'logo-small' : ''}`}>
      <svg viewBox="0 0 32 32" role="img" aria-label="Repo Doctor">
        <defs>
          <linearGradient id="logo-gradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#34d399" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="28" height="28" rx="9" fill="url(#logo-gradient)" />
        <path
          d="M8 17h4.2l2.1-5.4 3.4 11 2.2-5.6H24"
          fill="none"
          stroke="#fff"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="logo-text">Repo Doctor</span>
    </span>
  );
}

/**
 * 全站顶栏。home 用深色透明版本，报告/进度页用浅色版本。
 * 「评分说明」用弹窗展示权重，避免用户对分数来源产生黑盒感。
 */
export function SiteHeader({ variant = 'light' }: { variant?: 'light' | 'dark' }) {
  const [open, setOpen] = useState(false);

  return (
    <header className={`site-header ${variant}`}>
      <div className="header-inner">
        <button className="brand-button" onClick={() => navigate('#/')} aria-label="返回首页">
          <Logo />
        </button>
        <nav className="header-nav">
          <span className="header-badge">
            <GithubOutlined /> 支持 GitHub 公开仓库
          </span>
          <button className="ghost-link" onClick={() => setOpen(true)}>
            评分说明
          </button>
        </nav>
      </div>

      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        title="接入就绪度评分模型"
        width={620}
      >
        <p className="modal-lead">
          总分 100，由四个维度加权组成。扣分只来自具体检测项，报告里每一条风险都能对应到分数变化。
        </p>
        <table className="score-table">
          <thead>
            <tr>
              <th>维度</th>
              <th>满分</th>
              <th>检测项与分值</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>可运行性</td>
              <td>30</td>
              <td>README 15 · 依赖清单 9 · 启动 / 构建脚本 6</td>
            </tr>
            <tr>
              <td>跨平台</td>
              <td>20</td>
              <td>Windows 专用脚本 10 · 硬编码绝对路径 10</td>
            </tr>
            <tr>
              <td>安全合规</td>
              <td>40</td>
              <td>密钥与令牌 32 · 环境变量治理 8</td>
            </tr>
            <tr>
              <td>工程规范</td>
              <td>10</td>
              <td>.gitignore 3 · LICENSE 3 · CI 2 · 容器化 2</td>
            </tr>
          </tbody>
        </table>
        <p className="modal-note">
          等级：≥85 接入就绪 · 70–84 小修可接 · 50–69 需要整改 · &lt;50 暂不建议接入。
          维度内部有封顶，避免单个问题把整项清零后失去区分度。
        </p>
      </Modal>
    </header>
  );
}
